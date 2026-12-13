//! 记账本的 CloudKit 扩展：用 CKSyncEngine 把账本记录同步到用户自己的 iCloud 私有数据库。
//!
//! 分工：
//! - 这里负责 CloudKit 本身：容器和账号检查、记录区（zone）、CKSyncEngine 的状态保存、把记录转成
//!   CKRecord、冲突时拿到服务器上的版本、记住每条记录在服务器上的最新版本（保存时要带上它的 change tag）。
//! - 谁赢、怎么合并都不在这里决定：每条记录带着 TSX 算好的时间戳（`stamp`）和删除标记（`deleted`，
//!   软删除），收到的变化和冲突原样交给 TSX（`cloud.ts` / `sync.ts`），那部分可以完整测试。
//!
//! 同步不自动进行（`automaticallySync = false`）：TSX 决定何时 `fetch` / `send`，每次调用把这期间
//! CKSyncEngine 报告的事件一起返回，流程是确定的。
//!
//! CloudKit 结构（私有数据库，记录区 `Ledger`）：
//! - 记录类型 `Entry`、`Account`、`Category`、`Recurring`、`Setting`（预算、排序），按记录键的前缀决定；
//! - 字段：`key`（String，记录键）、`payload`（String，记录内容 JSON）、`stamp`（Int64，修改时间戳）、
//!   `deleted`（Int64，0/1）、`schema`（Int64，当前为 1）；
//! - recordName 是记录键 UTF-8 的十六进制（键里有中文分类名，而 recordName 只能是 ASCII）。

use nsh_core::prelude::*;
#[cfg(any(target_os = "ios",target_os = "macos"))]
mod drive;

#[native_module("cloudkit-native")]
fn native(registry: &mut Registry) {
    registry.module::<CloudKit>();
}

/// 一条同步记录。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CloudRecord {
    /// 记录键，如 `e:<id>`、`a:<id>`、`c:expense:餐饮`、`budget:total`。
    pub key: String,
    /// 修改时间戳（毫秒，由 TSX 的同步时钟给出）。
    pub stamp: f64,
    /// 已删除（软删除：留在服务器上，带着删除时间）。
    pub deleted: bool,
    /// 记录内容 JSON；删除时为空。
    pub payload: String,
}

/// 一次 fetch / send 期间发生的事。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CloudEvent {
    /// `fetched` 拉到的变化；`saved` 保存成功；`conflict` 服务器上的版本更新，附服务器版本；
    /// `failed` 保存失败（附原因）；`zoneDeleted` 记录区被删（reason：deleted / purged / encryptedDataReset）；
    /// `account` 账号变化（reason：signIn / signOut / switchAccounts）；`error` 整次操作失败。
    pub kind: String,
    pub records: Vec<CloudRecord>,
    pub reason: String,
    pub message: String,
}

/// 启动结果。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CloudStart {
    /// 可以同步。
    pub available: bool,
    /// 不可用的原因（中文，给用户看）。
    pub reason: String,
    /// 本机第一次（或重置后）连接这个账号：没有保存的同步状态，需要把本机全部记录上传一遍。
    pub fresh: bool,
}

/// CloudKit 同步。
#[module]
pub struct CloudKit;

#[module]
impl CloudKit {
    /// Folder access granted locally. Only fixed file names are accepted.
    pub async fn drive(action: String, body: String) -> Result<String,String> {
        #[cfg(any(target_os = "ios",target_os = "macos"))]
        { drive::run(action,body).await }
        #[cfg(not(any(target_os = "ios",target_os = "macos")))]
        { let _ = (action,body); Err("文件同步需要 Mac 或 iPhone".into()) }
    }

    /// 检查 iCloud 账号，创建（或恢复）CKSyncEngine。`state_dir` 是保存同步状态的目录（应用数据目录）。
    pub async fn start(container: String, state_dir: String) -> CloudStart {
        imp::start(container, state_dir).await
    }

    /// 把要上传的记录交给同步引擎（下次 `send` 时上传）。
    pub fn enqueue(records: Vec<CloudRecord>) -> Result<(), String> {
        imp::enqueue(records)
    }

    /// 从服务器拉取变化，返回这期间的事件。
    pub async fn fetch() -> Vec<CloudEvent> {
        imp::run(imp::Op::Fetch).await
    }

    /// 上传待发送的记录，返回这期间的事件。
    pub async fn send() -> Vec<CloudEvent> {
        imp::run(imp::Op::Send).await
    }

    /// 停止同步引擎（关闭同步时）。`forget` 为真时同时删除本机保存的同步状态（下次开启从头开始）。
    pub fn stop(forget: bool) {
        imp::stop(forget)
    }
}

/// 记录键 ↔ recordName。
pub fn record_name(key: &str) -> String {
    let mut s = String::with_capacity(1 + key.len() * 2);
    s.push('k');
    for b in key.as_bytes() {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

pub fn key_of(record_name: &str) -> Option<String> {
    let hex = record_name.strip_prefix('k')?;
    if hex.len() % 2 != 0 {
        return None;
    }
    let bytes: Option<Vec<u8>> = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).ok()).collect();
    String::from_utf8(bytes?).ok()
}

/// 记录键前缀 → 记录类型。
pub fn record_type(key: &str) -> &'static str {
    match key.split(':').next() {
        Some("e") => "Entry",
        Some("a") => "Account",
        Some("c") => "Category",
        Some("r") => "Recurring",
        _ => "Setting",
    }
}

fn event(kind: &str) -> CloudEvent {
    CloudEvent { kind: kind.into(), records: Vec::new(), reason: String::new(), message: String::new() }
}

#[cfg(target_vendor = "apple")]
mod imp {
    use std::collections::HashMap;
    use std::panic::AssertUnwindSafe;
    use std::path::{Path, PathBuf};
    use std::ptr::NonNull;
    use std::sync::{Arc, Mutex};

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{AllocAnyThread, ClassType, DefinedClass, define_class, msg_send};
    use objc2_cloud_kit::{
        CKAccountStatus, CKContainer, CKCurrentUserDefaultName, CKErrorCode, CKRecord, CKRecordChangedErrorServerRecordKey, CKRecordID,
        CKRecordValue, CKRecordZone, CKRecordZoneID, CKSyncEngine, CKSyncEngineAccountChangeType, CKSyncEngineConfiguration,
        CKSyncEngineDelegate, CKSyncEngineEvent, CKSyncEngineEventType, CKSyncEnginePendingDatabaseChange,
        CKSyncEnginePendingRecordZoneChange, CKSyncEnginePendingRecordZoneChangeType, CKSyncEnginePendingZoneSave,
        CKSyncEngineRecordZoneChangeBatch, CKSyncEngineSendChangesContext, CKSyncEngineStateSerialization,
        CKSyncEngineZoneDeletionReason,
    };
    use objc2_foundation::{NSArray, NSData, NSError, NSKeyedArchiver, NSKeyedUnarchiver, NSNumber, NSString};

    use super::{CloudEvent, CloudRecord, CloudStart, event, key_of, record_name, record_type};

    const ZONE: &str = "Ledger";
    const STATE_FILE: &str = "cloudkit-state.bin";
    const RECORDS_FILE: &str = "cloudkit-records.bin";

    // ---------- 共享状态（委托回调在 CKSyncEngine 的后台队列上） ----------

    #[derive(Default)]
    struct Inner {
        /// 待上传的记录（recordName → 记录），保存成功后移除。
        pending: HashMap<String, CloudRecord>,
        /// 每条记录在服务器上最后已知的版本（整条 CKRecord 归档），保存时以它为底，带上 change tag。
        known: HashMap<String, Vec<u8>>,
        known_dirty: bool,
        events: Vec<CloudEvent>,
        dir: PathBuf,
    }

    struct Shared {
        inner: Mutex<Inner>,
    }

    impl Shared {
        fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
            self.inner.lock().unwrap_or_else(|e| e.into_inner())
        }
    }

    struct Engine {
        engine: Retained<CKSyncEngine>,
        _delegate: Retained<Delegate>,
        shared: Arc<Shared>,
        container: String,
    }
    // SAFETY: CKSyncEngine 和委托对象可以在任意线程使用（Apple 文档：线程安全）；这里只在锁里取用。
    unsafe impl Send for Engine {}

    static ENGINE: Mutex<Option<Engine>> = Mutex::new(None);

    fn engine_lock() -> std::sync::MutexGuard<'static, Option<Engine>> {
        ENGINE.lock().unwrap_or_else(|e| e.into_inner())
    }

    // ---------- 委托 ----------

    define_class!(
        // SAFETY: NSObject 没有子类化要求；Delegate 没有实现 Drop。
        #[unsafe(super(NSObject))]
        #[name = "AutoledgerSyncEngineDelegate"]
        #[ivars = Arc<Shared>]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl CKSyncEngineDelegate for Delegate {
            #[unsafe(method(syncEngine:handleEvent:))]
            unsafe fn sync_engine_handle_event(&self, engine: &CKSyncEngine, ev: &CKSyncEngineEvent) {
                let shared = self.ivars().clone();
                let _ = std::panic::catch_unwind(AssertUnwindSafe(|| unsafe { handle_event(&shared, engine, ev) }));
            }

            #[unsafe(method_id(syncEngine:nextRecordZoneChangeBatchForContext:))]
            unsafe fn sync_engine_next_batch(
                &self,
                engine: &CKSyncEngine,
                context: &CKSyncEngineSendChangesContext,
            ) -> Option<Retained<CKSyncEngineRecordZoneChangeBatch>> {
                let shared = self.ivars().clone();
                std::panic::catch_unwind(AssertUnwindSafe(|| unsafe { next_batch(&shared, engine, context) })).ok().flatten()
            }
        }
    );

    impl Delegate {
        fn new(shared: Arc<Shared>) -> Retained<Self> {
            let this = Self::alloc().set_ivars(shared);
            unsafe { msg_send![super(this), init] }
        }
    }

    // ---------- CKRecord 转换 ----------

    fn zone_id() -> Retained<CKRecordZoneID> {
        unsafe { CKRecordZoneID::initWithZoneName_ownerName(CKRecordZoneID::alloc(), &NSString::from_str(ZONE), CKCurrentUserDefaultName) }
    }

    fn record_id(name: &str) -> Retained<CKRecordID> {
        unsafe { CKRecordID::initWithRecordName_zoneID(CKRecordID::alloc(), &NSString::from_str(name), &zone_id()) }
    }

    fn archive(obj: &AnyObject) -> Option<Vec<u8>> {
        unsafe { NSKeyedArchiver::archivedDataWithRootObject_requiringSecureCoding_error(obj, true) }.ok().map(|d| d.to_vec())
    }

    fn unarchive<T: ClassType + objc2::DowncastTarget>(bytes: &[u8]) -> Option<Retained<T>> {
        let data = NSData::with_bytes(bytes);
        let obj = unsafe { NSKeyedUnarchiver::unarchivedObjectOfClass_fromData_error(T::class(), &data) }.ok()?;
        obj.downcast::<T>().ok()
    }

    fn field_string(r: &CKRecord, k: &str) -> Option<String> {
        let v = unsafe { r.objectForKey(&NSString::from_str(k)) }?;
        let any: &AnyObject = v.as_ref();
        any.downcast_ref::<NSString>().map(|s| s.to_string())
    }

    fn field_i64(r: &CKRecord, k: &str) -> Option<i64> {
        let v = unsafe { r.objectForKey(&NSString::from_str(k)) }?;
        let any: &AnyObject = v.as_ref();
        any.downcast_ref::<NSNumber>().map(|n| n.as_i64())
    }

    fn set_field(r: &CKRecord, k: &str, v: &ProtocolObject<dyn CKRecordValue>) {
        unsafe { r.setObject_forKey(Some(v), &NSString::from_str(k)) }
    }

    /// 服务器上的 CKRecord → 记录。不是本应用写的记录返回 None。
    fn from_ck(r: &CKRecord) -> Option<CloudRecord> {
        let name = unsafe { r.recordID().recordName() }.to_string();
        let key = field_string(r, "key").or_else(|| key_of(&name))?;
        Some(CloudRecord {
            key,
            stamp: field_i64(r, "stamp").unwrap_or(0) as f64,
            deleted: field_i64(r, "deleted").unwrap_or(0) != 0,
            payload: field_string(r, "payload").unwrap_or_default(),
        })
    }

    /// 记录 → 要保存的 CKRecord：以服务器上最后已知的版本为底（带 change tag），没有就新建。
    fn to_ck(rec: &CloudRecord, known: Option<&Vec<u8>>) -> Retained<CKRecord> {
        let name = record_name(&rec.key);
        let r = known.and_then(|b| unarchive::<CKRecord>(b)).unwrap_or_else(|| unsafe {
            CKRecord::initWithRecordType_recordID(CKRecord::alloc(), &NSString::from_str(record_type(&rec.key)), &record_id(&name))
        });
        set_field(&r, "key", ProtocolObject::from_ref(&*NSString::from_str(&rec.key)));
        set_field(&r, "payload", ProtocolObject::from_ref(&*NSString::from_str(if rec.deleted { "" } else { &rec.payload })));
        set_field(&r, "stamp", ProtocolObject::from_ref(&*NSNumber::new_i64(rec.stamp as i64)));
        set_field(&r, "deleted", ProtocolObject::from_ref(&*NSNumber::new_i64(rec.deleted as i64)));
        set_field(&r, "schema", ProtocolObject::from_ref(&*NSNumber::new_i64(1)));
        r
    }

    fn remember(inner: &mut Inner, r: &CKRecord) {
        let name = unsafe { r.recordID().recordName() }.to_string();
        if let Some(bytes) = archive(r) {
            inner.known.insert(name, bytes);
            inner.known_dirty = true;
        }
    }

    // ---------- 事件 ----------

    fn err_text(e: &NSError) -> String {
        e.localizedDescription().to_string()
    }

    fn pending_save(name: &str) -> Retained<CKSyncEnginePendingRecordZoneChange> {
        unsafe {
            CKSyncEnginePendingRecordZoneChange::initWithRecordID_type(
                CKSyncEnginePendingRecordZoneChange::alloc(),
                &record_id(name),
                CKSyncEnginePendingRecordZoneChangeType::SaveRecord,
            )
        }
    }

    fn save_zone_change() -> Retained<CKSyncEnginePendingDatabaseChange> {
        let zone = unsafe { CKRecordZone::initWithZoneID(CKRecordZone::alloc(), &zone_id()) };
        let save = unsafe { CKSyncEnginePendingZoneSave::initWithZone(CKSyncEnginePendingZoneSave::alloc(), &zone) };
        Retained::into_super(save)
    }

    unsafe fn handle_event(shared: &Shared, engine: &CKSyncEngine, ev: &CKSyncEngineEvent) {
        let t = unsafe { ev.r#type() };
        if t == CKSyncEngineEventType::StateUpdate {
            let s = unsafe { ev.stateUpdateEvent().stateSerialization() };
            let dir = shared.lock().dir.clone();
            if let Some(bytes) = archive(&s) {
                let _ = write_atomic(&dir.join(STATE_FILE), &bytes);
            }
        } else if t == CKSyncEngineEventType::AccountChange {
            let change = unsafe { ev.accountChangeEvent().changeType() };
            let reason = if change == CKSyncEngineAccountChangeType::SignIn {
                "signIn"
            } else if change == CKSyncEngineAccountChangeType::SignOut {
                "signOut"
            } else {
                "switchAccounts"
            };
            let mut inner = shared.lock();
            if reason != "signIn" {
                // 换了账号：之前账号的服务器版本不能再用。
                inner.known.clear();
                inner.known_dirty = true;
                inner.pending.clear();
            }
            inner.events.push(CloudEvent { reason: reason.into(), ..event("account") });
        } else if t == CKSyncEngineEventType::FetchedDatabaseChanges {
            let e = unsafe { ev.fetchedDatabaseChangesEvent() };
            for d in unsafe { e.deletions() }.iter() {
                if unsafe { d.zoneID().zoneName() }.to_string() != ZONE {
                    continue;
                }
                let r = unsafe { d.reason() };
                let reason = if r == CKSyncEngineZoneDeletionReason::Purged {
                    "purged"
                } else if r == CKSyncEngineZoneDeletionReason::EncryptedDataReset {
                    "encryptedDataReset"
                } else {
                    "deleted"
                };
                let mut inner = shared.lock();
                inner.known.clear();
                inner.known_dirty = true;
                inner.events.push(CloudEvent { reason: reason.into(), ..event("zoneDeleted") });
            }
        } else if t == CKSyncEngineEventType::FetchedRecordZoneChanges {
            let e = unsafe { ev.fetchedRecordZoneChangesEvent() };
            let mut inner = shared.lock();
            let mut records = Vec::new();
            for r in unsafe { e.modifications() }.iter() {
                remember(&mut inner, &r);
                if let Some(rec) = from_ck(&r) {
                    records.push(rec);
                }
            }
            for d in unsafe { e.deletions() }.iter() {
                // 本应用只做软删除；这里是别的途径删掉的记录，当作很早以前删除（stamp 0），本机有更新的版本会重新上传。
                let name = unsafe { d.recordID().recordName() }.to_string();
                inner.known.remove(&name);
                inner.known_dirty = true;
                if let Some(key) = key_of(&name) {
                    records.push(CloudRecord { key, stamp: 0.0, deleted: true, payload: String::new() });
                }
            }
            if !records.is_empty() {
                inner.events.push(CloudEvent { records, ..event("fetched") });
            }
        } else if t == CKSyncEngineEventType::SentRecordZoneChanges {
            let e = unsafe { ev.sentRecordZoneChangesEvent() };
            let mut inner = shared.lock();
            let mut saved = Vec::new();
            for r in unsafe { e.savedRecords() }.iter() {
                remember(&mut inner, &r);
                let name = unsafe { r.recordID().recordName() }.to_string();
                if let Some(rec) = from_ck(&r) {
                    // 保存期间又有更新的版本排队了，就留着它。
                    if inner.pending.get(&name).is_some_and(|p| p.stamp <= rec.stamp) {
                        inner.pending.remove(&name);
                    }
                    saved.push(rec);
                }
            }
            if !saved.is_empty() {
                inner.events.push(CloudEvent { records: saved, ..event("saved") });
            }
            let mut retry: Vec<Retained<CKSyncEnginePendingRecordZoneChange>> = Vec::new();
            let mut need_zone = false;
            let mut conflicts = Vec::new();
            for f in unsafe { e.failedRecordSaves() }.iter() {
                let rec = unsafe { f.record() };
                let err = unsafe { f.error() };
                let name = unsafe { rec.recordID().recordName() }.to_string();
                let code = CKErrorCode(err.code());
                if code == CKErrorCode::ServerRecordChanged {
                    // 服务器上有更新的版本：记住它，交给 TSX 按时间戳决定；本机赢的话 TSX 会再次 enqueue。
                    let server = err.userInfo().objectForKey(unsafe { CKRecordChangedErrorServerRecordKey });
                    if let Some(server) = server.and_then(|o| o.downcast::<CKRecord>().ok()) {
                        remember(&mut inner, &server);
                        if let Some(r) = from_ck(&server) {
                            conflicts.push(r);
                        }
                    }
                    inner.pending.remove(&name);
                } else if code == CKErrorCode::ZoneNotFound || code == CKErrorCode::UserDeletedZone {
                    need_zone = true;
                    retry.push(pending_save(&name));
                } else if code == CKErrorCode::UnknownItem {
                    // 手里的服务器版本已经不存在：丢掉它，作为新记录重传。
                    inner.known.remove(&name);
                    inner.known_dirty = true;
                    retry.push(pending_save(&name));
                } else if code == CKErrorCode::NetworkFailure
                    || code == CKErrorCode::NetworkUnavailable
                    || code == CKErrorCode::ServiceUnavailable
                    || code == CKErrorCode::RequestRateLimited
                    || code == CKErrorCode::ZoneBusy
                    || code == CKErrorCode::AccountTemporarilyUnavailable
                {
                    retry.push(pending_save(&name));
                    inner.events.push(CloudEvent { message: err_text(&err), reason: "retry".into(), ..event("failed") });
                } else {
                    inner.events.push(CloudEvent { message: err_text(&err), reason: format!("{}", code.0), ..event("failed") });
                }
            }
            if !conflicts.is_empty() {
                inner.events.push(CloudEvent { records: conflicts, ..event("conflict") });
            }
            drop(inner);
            let state = unsafe { engine.state() };
            if need_zone {
                unsafe { state.addPendingDatabaseChanges(&NSArray::from_retained_slice(&[save_zone_change()])) };
            }
            if !retry.is_empty() {
                unsafe { state.addPendingRecordZoneChanges(&NSArray::from_retained_slice(&retry)) };
            }
        } else if t == CKSyncEngineEventType::SentDatabaseChanges {
            let e = unsafe { ev.sentDatabaseChangesEvent() };
            let mut inner = shared.lock();
            for f in unsafe { e.failedZoneSaves() }.iter() {
                let err = unsafe { f.error() };
                inner.events.push(CloudEvent { message: err_text(&err), reason: "zone".into(), ..event("failed") });
            }
        }
    }

    unsafe fn next_batch(
        shared: &Arc<Shared>,
        engine: &CKSyncEngine,
        context: &CKSyncEngineSendChangesContext,
    ) -> Option<Retained<CKSyncEngineRecordZoneChangeBatch>> {
        let scope = unsafe { context.options().scope() };
        let all = unsafe { engine.state().pendingRecordZoneChanges() };
        let wanted: Vec<Retained<CKSyncEnginePendingRecordZoneChange>> =
            all.iter().filter(|c| unsafe { scope.containsPendingRecordZoneChange(c) }).collect();
        if wanted.is_empty() {
            return None;
        }
        let pending = NSArray::from_retained_slice(&wanted);
        let shared = shared.clone();
        let provider = RcBlock::new(move |id: NonNull<CKRecordID>| -> *mut CKRecord {
            // SAFETY: 引擎在回调期间保证 recordID 有效。
            let name = unsafe { id.as_ref().recordName() }.to_string();
            let inner = shared.lock();
            match inner.pending.get(&name) {
                // 返回 nil：引擎跳过这条（本机重启后丢了内容的旧待办，TSX 启动时会重新 enqueue）。
                None => std::ptr::null_mut(),
                Some(rec) => Retained::autorelease_return(to_ck(rec, inner.known.get(&name))),
            }
        });
        unsafe { CKSyncEngineRecordZoneChangeBatch::initWithPendingChanges_recordProvider(CKSyncEngineRecordZoneChangeBatch::alloc(), &pending, &provider) }
    }

    // ---------- 文件 ----------

    fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, bytes)?;
        std::fs::rename(&tmp, path)
    }

    /// 已知服务器版本的文件：重复的 [名字长度 u32][名字][数据长度 u32][数据]。
    fn load_known(path: &Path) -> HashMap<String, Vec<u8>> {
        let mut out = HashMap::new();
        let Ok(b) = std::fs::read(path) else { return out };
        let mut i = 0usize;
        let take = |n: usize, i: &mut usize| -> Option<Vec<u8>> {
            let s = b.get(*i..*i + n)?.to_vec();
            *i += n;
            Some(s)
        };
        while let Some(n) = take(4, &mut i) {
            let n = u32::from_le_bytes(n.try_into().unwrap()) as usize;
            let Some(name) = take(n, &mut i).and_then(|v| String::from_utf8(v).ok()) else { break };
            let Some(m) = take(4, &mut i) else { break };
            let m = u32::from_le_bytes(m.try_into().unwrap()) as usize;
            let Some(data) = take(m, &mut i) else { break };
            out.insert(name, data);
        }
        out
    }

    fn save_known(path: &Path, known: &HashMap<String, Vec<u8>>) {
        let mut b = Vec::new();
        for (name, data) in known {
            b.extend_from_slice(&(name.len() as u32).to_le_bytes());
            b.extend_from_slice(name.as_bytes());
            b.extend_from_slice(&(data.len() as u32).to_le_bytes());
            b.extend_from_slice(data);
        }
        let _ = write_atomic(path, &b);
    }

    // ---------- 接口 ----------

    fn unavailable(reason: impl Into<String>) -> CloudStart {
        CloudStart { available: false, reason: reason.into(), fresh: false }
    }

    async fn account_status(container: &CKContainer) -> Result<(), String> {
        let (tx, rx) = futures_channel::oneshot::channel::<Result<(), String>>();
        let tx = Mutex::new(Some(tx));
        let block = RcBlock::new(move |status: CKAccountStatus, error: *mut NSError| {
            let r = if !error.is_null() {
                Err(format!("无法检查 iCloud 账号：{}", err_text(unsafe { &*error })))
            } else if status == CKAccountStatus::Available {
                Ok(())
            } else if status == CKAccountStatus::NoAccount {
                Err("没有登录 iCloud。请在系统设置中登录 Apple ID 并打开 iCloud".into())
            } else if status == CKAccountStatus::Restricted {
                Err("iCloud 被限制使用（家长控制或设备管理）".into())
            } else if status == CKAccountStatus::TemporarilyUnavailable {
                Err("iCloud 暂时不可用，请在系统设置中确认 Apple ID 状态".into())
            } else {
                Err("无法确定 iCloud 账号状态".into())
            };
            if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                let _ = tx.send(r);
            }
        });
        unsafe { container.accountStatusWithCompletionHandler(&block) };
        rx.await.map_err(|_| "检查 iCloud 账号时被中断".to_string())?
    }

    pub async fn start(container_id: String, state_dir: String) -> CloudStart {
        if AnyClass::get(c"CKSyncEngine").is_none() {
            return unavailable("iCloud 同步需要 macOS 14 / iOS 17 或更新的系统");
        }
        if engine_lock().as_ref().is_some_and(|e| e.container == container_id) {
            return CloudStart { available: true, reason: String::new(), fresh: false };
        }
        let dir = PathBuf::from(&state_dir).join("cloudkit");
        if let Err(e) = std::fs::create_dir_all(&dir) {
            return unavailable(format!("无法创建同步状态目录：{e}"));
        }
        // 没有 iCloud entitlements 时，CloudKit 创建容器会直接让进程崩溃（断言陷阱，不是可捕获的异常），
        // 所以先检查自己的签名里有没有这个容器（nsh run 的开发宿主、未签名的包都没有）。
        if !entitlements::has_container(&container_id) {
            return unavailable(format!(
                "这个版本没有 iCloud 权限（容器 {container_id}）。iCloud 同步需要用带 CloudKit 能力的描述文件签名打包，开发运行（nsh run）时不可用"
            ));
        }
        let id = NSString::from_str(&container_id);
        let container = match objc2::exception::catch(AssertUnwindSafe(|| unsafe { CKContainer::containerWithIdentifier(&id) })) {
            Ok(c) => c,
            Err(_) => return unavailable(format!("无法访问 iCloud 容器 {container_id}，请确认应用已签名并带有 CloudKit 权限")),
        };
        if let Err(reason) = account_status(&container).await {
            return unavailable(reason);
        }

        let state_bytes = std::fs::read(dir.join(STATE_FILE)).ok();
        let state = state_bytes.as_deref().and_then(unarchive::<CKSyncEngineStateSerialization>);
        let fresh = state.is_none();
        let known = if fresh { HashMap::new() } else { load_known(&dir.join(RECORDS_FILE)) };
        let shared = Arc::new(Shared {
            inner: Mutex::new(Inner { known, dir: dir.clone(), ..Inner::default() }),
        });
        let delegate = Delegate::new(shared.clone());
        let built = objc2::exception::catch(AssertUnwindSafe(|| unsafe {
            let db = container.privateCloudDatabase();
            let config = CKSyncEngineConfiguration::initWithDatabase_stateSerialization_delegate(
                CKSyncEngineConfiguration::alloc(),
                &db,
                state.as_deref(),
                ProtocolObject::from_ref(&*delegate),
            );
            config.setAutomaticallySync(false);
            let engine = CKSyncEngine::initWithConfiguration(CKSyncEngine::alloc(), &config);
            if fresh {
                engine.state().addPendingDatabaseChanges(&NSArray::from_retained_slice(&[save_zone_change()]));
            }
            engine
        }));
        let engine = match built {
            Ok(e) => e,
            Err(_) => return unavailable("CloudKit 同步引擎启动失败"),
        };
        *engine_lock() = Some(Engine { engine, _delegate: delegate, shared, container: container_id });
        CloudStart { available: true, reason: String::new(), fresh }
    }

    pub fn enqueue(records: Vec<CloudRecord>) -> Result<(), String> {
        let guard = engine_lock();
        let e = guard.as_ref().ok_or("同步还没有启动")?;
        let mut changes = Vec::with_capacity(records.len());
        {
            let mut inner = e.shared.lock();
            for r in records {
                let name = record_name(&r.key);
                changes.push(pending_save(&name));
                inner.pending.insert(name, r);
            }
        }
        if !changes.is_empty() {
            unsafe { e.engine.state().addPendingRecordZoneChanges(&NSArray::from_retained_slice(&changes)) };
        }
        Ok(())
    }

    pub enum Op {
        Fetch,
        Send,
    }

    pub async fn run(op: Op) -> Vec<CloudEvent> {
        let (engine, shared) = {
            let guard = engine_lock();
            match guard.as_ref() {
                Some(e) => (EngineRef(e.engine.clone()), e.shared.clone()),
                None => return vec![CloudEvent { message: "同步还没有启动".into(), ..event("error") }],
            }
        };
        let (tx, rx) = futures_channel::oneshot::channel::<Option<String>>();
        let tx = Mutex::new(Some(tx));
        let done = RcBlock::new(move |error: *mut NSError| {
            let msg = (!error.is_null()).then(|| err_text(unsafe { &*error }));
            if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                let _ = tx.send(msg);
            }
        });
        unsafe {
            match op {
                Op::Fetch => engine.0.fetchChangesWithCompletionHandler(Some(&done)),
                Op::Send => engine.0.sendChangesWithCompletionHandler(Some(&done)),
            }
        }
        drop(engine);
        let error = rx.await.unwrap_or_else(|_| Some("同步被中断".into()));
        let mut inner = shared.lock();
        if inner.known_dirty {
            save_known(&inner.dir.join(RECORDS_FILE), &inner.known);
            inner.known_dirty = false;
        }
        let mut events = std::mem::take(&mut inner.events);
        if let Some(message) = error {
            events.push(CloudEvent { message, ..event("error") });
        }
        events
    }

    /// 签名不保证包含 CloudKit。缺少授权时不能尝试构造 CKContainer。
    mod entitlements {
        #[cfg(target_os = "macos")]
        pub fn has_container(container: &str) -> bool {
            use objc2::rc::Retained;
            use objc2::runtime::AnyObject;
            use objc2_foundation::{NSArray, NSString};
            use std::ffi::c_void;

            #[link(name = "Security", kind = "framework")]
            unsafe extern "C" {
                fn SecTaskCreateFromSelf(allocator: *const c_void) -> *mut c_void;
                fn SecTaskCopyValueForEntitlement(task: *mut c_void, entitlement: *const c_void, error: *mut *mut c_void) -> *mut c_void;
            }
            #[link(name = "CoreFoundation", kind = "framework")]
            unsafe extern "C" {
                fn CFRelease(cf: *const c_void);
            }
            let key = NSString::from_str("com.apple.developer.icloud-container-identifiers");
            unsafe {
                let task = SecTaskCreateFromSelf(std::ptr::null());
                if task.is_null() {
                    return false;
                }
                let value = SecTaskCopyValueForEntitlement(task, Retained::as_ptr(&key).cast(), std::ptr::null_mut());
                CFRelease(task);
                // Copy 规则：拿到的是 +1 的对象，交给 Retained 释放。CFArray 与 NSArray 免费桥接。
                let Some(value) = Retained::<AnyObject>::from_raw(value.cast()) else { return false };
                let Some(list) = value.downcast_ref::<NSArray>() else { return false };
                list.iter().any(|v| v.downcast_ref::<NSString>().is_some_and(|s| s.to_string() == container))
            }
        }

        #[cfg(not(target_os = "macos"))]
        pub fn has_container(container: &str) -> bool {
            // Only an explicitly provisioned CloudKit build may opt in.
            // A personal team profile can sign an app but cannot use iCloud.
            container != "iCloud.com.example.app"
                && option_env!("LEDGER_SIGNED_CLOUDKIT_CONTAINER") == Some(container)
        }
    }

    struct EngineRef(Retained<CKSyncEngine>);
    // SAFETY: 见 Engine。
    unsafe impl Send for EngineRef {}

    pub fn stop(forget: bool) {
        let old = engine_lock().take();
        if forget {
            let dir = old.as_ref().map(|e| e.shared.lock().dir.clone());
            if let Some(dir) = dir {
                let _ = std::fs::remove_file(dir.join(STATE_FILE));
                let _ = std::fs::remove_file(dir.join(RECORDS_FILE));
            }
        }
    }
}

#[cfg(not(target_vendor = "apple"))]
mod imp {
    use super::{CloudEvent, CloudRecord, CloudStart, event};

    pub async fn start(_container: String, _state_dir: String) -> CloudStart {
        CloudStart { available: false, reason: "iCloud 同步只在 macOS 和 iOS 上可用".into(), fresh: false }
    }
    pub fn enqueue(_records: Vec<CloudRecord>) -> Result<(), String> {
        Err("iCloud 同步只在 macOS 和 iOS 上可用".into())
    }
    pub enum Op {
        Fetch,
        Send,
    }
    pub async fn run(_op: Op) -> Vec<CloudEvent> {
        vec![CloudEvent { message: "iCloud 同步只在 macOS 和 iOS 上可用".into(), ..event("error") }]
    }
    pub fn stop(_forget: bool) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn record_names_are_ascii_and_round_trip() {
        for key in ["e:abc123", "c:expense:餐饮", "budget:cat:人情", "order:accounts", "a:acc-cash"] {
            let name = record_name(key);
            assert!(name.is_ascii() && name.len() <= 255, "{name}");
            assert_eq!(key_of(&name).as_deref(), Some(key));
        }
        assert_eq!(key_of("x123"), None);
        assert_eq!(key_of("k1"), None);
    }

    #[test]
    fn record_types_follow_key_prefixes() {
        assert_eq!(record_type("e:1"), "Entry");
        assert_eq!(record_type("a:acc-cash"), "Account");
        assert_eq!(record_type("c:income:工资"), "Category");
        assert_eq!(record_type("r:r1"), "Recurring");
        assert_eq!(record_type("budget:total"), "Setting");
        assert_eq!(record_type("order:categories"), "Setting");
    }

    /// 本机没有 CloudKit 权限时，start 要返回原因，不能崩溃。
    #[test]
    fn start_reports_a_reason_without_entitlements() {
        let dir = std::env::temp_dir().join("cloudkit-native-test");
        let r = futures_executor_block_on(CloudKit::start("iCloud.com.example.app".into(), dir.to_string_lossy().into()));
        if !r.available {
            assert!(!r.reason.is_empty());
        }
    }

    /// 最小的 block_on，免得为测试加依赖。
    fn futures_executor_block_on<F: std::future::Future>(f: F) -> F::Output {
        use std::task::{Context, Poll, RawWaker, RawWakerVTable, Waker};
        fn noop(_: *const ()) {}
        fn clone(p: *const ()) -> RawWaker {
            RawWaker::new(p, &VTABLE)
        }
        static VTABLE: RawWakerVTable = RawWakerVTable::new(clone, noop, noop, noop);
        let waker = unsafe { Waker::from_raw(RawWaker::new(std::ptr::null(), &VTABLE)) };
        let mut cx = Context::from_waker(&waker);
        let mut f = std::pin::pin!(f);
        loop {
            if let Poll::Ready(v) = f.as_mut().poll(&mut cx) {
                return v;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }
}
