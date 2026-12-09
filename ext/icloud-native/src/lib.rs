//! 记账本的 iCloud 扩展：在应用的 iCloud 云盘容器里读写一个文件。
//!
//! 这里只做文件读写，不做任何合并判断：合并、冲突处理、何时同步都在 TSX（`sync.ts`、`cloud.ts`），
//! 那部分是纯函数，可以在没有 iCloud 的机器上完整测试。
//!
//! - 读写都经过 `NSFileCoordinator`，和 iCloud 的同步进程协调，不会读到写了一半的文件。
//! - 读的时候一并返回 iCloud 产生的冲突版本（两台设备同时改了文件），由 TSX 合并后再写回，
//!   写回时把这些冲突版本标为已解决并删除。
//! - 文件还在云端没下载时，先触发下载，返回 `downloading`，TSX 稍后再读。
//! - 所有调用都在后台线程进行：`URLForUbiquityContainerIdentifier` 和协调读写都可能阻塞。
//! - 非 Apple 平台返回 `available: false`。

use nsh_core::prelude::*;

#[native_module("icloud-native")]
fn native(registry: &mut Registry) {
    registry.module::<ICloud>();
}

/// iCloud 是否可用。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CloudStatus {
    /// 可以读写容器。
    pub available: bool,
    /// 不可用的原因（给用户看的中文），可用时为空。
    pub reason: String,
}

/// 读到的文件。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CloudFile {
    /// `ok` 读到了；`missing` 云端还没有这个文件；`downloading` 文件在云端，已开始下载，稍后再读。
    pub state: String,
    /// 文件内容（`ok` 时）。
    pub text: String,
    /// 文件修改时间，毫秒时间戳；没有时为 0。
    pub modified: f64,
    /// 尚未解决的冲突版本的内容（两台设备同时写入时 iCloud 保留的另一份）。
    pub conflicts: Vec<String>,
}

/// iCloud 云盘读写。`container` 是 iCloud 容器 ID（如 `iCloud.com.example.app`），`name` 是 Documents 下的文件名。
#[module]
pub struct ICloud;

#[module]
impl ICloud {
    /// 检查是否登录了 iCloud、是否能访问应用的容器。
    pub async fn status(container: String) -> CloudStatus {
        background(move || imp::status(&container)).await.unwrap_or_else(|e| CloudStatus { available: false, reason: e })
    }

    /// 读取容器 Documents 下的文件，并带上未解决的冲突版本。
    pub async fn read(container: String, name: String) -> Result<CloudFile, String> {
        background(move || imp::read(&container, &name)).await?
    }

    /// 原子地写入文件；`resolve_conflicts` 为真时，把读到的冲突版本标为已解决并删除。
    pub async fn write(container: String, name: String, text: String, resolve_conflicts: bool) -> Result<(), String> {
        background(move || imp::write(&container, &name, &text, resolve_conflicts)).await?
    }
}

async fn background<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    let (tx, rx) = futures_channel::oneshot::channel();
    std::thread::spawn(move || {
        let _ = tx.send(f());
    });
    rx.await.map_err(|_| "iCloud 线程意外退出".to_string())
}

/// 文件名只允许简单名字，防止写到容器外面。
fn check_name(name: &str) -> Result<(), String> {
    let ok = !name.is_empty()
        && name.len() <= 128
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if ok { Ok(()) } else { Err(format!("文件名不合法：{name}")) }
}

#[cfg(target_vendor = "apple")]
mod imp {
    use std::cell::RefCell;
    use std::path::{Path, PathBuf};
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2::AllocAnyThread;
    use objc2::rc::Retained;
    use objc2_foundation::{
        NSError, NSFileCoordinator, NSFileCoordinatorReadingOptions, NSFileCoordinatorWritingOptions, NSFileManager,
        NSFileVersion, NSString, NSURL,
    };

    use super::{CloudFile, CloudStatus, check_name};

    fn err_text(e: &NSError) -> String {
        e.localizedDescription().to_string()
    }

    fn url_path(url: &NSURL) -> Option<PathBuf> {
        url.path().map(|p| PathBuf::from(p.to_string()))
    }

    /// 容器的 Documents 目录（不存在就创建）。
    fn documents(container: &str) -> Result<Retained<NSURL>, String> {
        let fm = NSFileManager::defaultManager();
        if fm.ubiquityIdentityToken().is_none() {
            return Err("没有登录 iCloud，或者关闭了 iCloud 云盘".into());
        }
        let id = NSString::from_str(container);
        let root = fm
            .URLForUbiquityContainerIdentifier(Some(&id))
            .ok_or_else(|| format!("无法访问 iCloud 容器 {container}，请检查应用的 iCloud 权限（entitlements）"))?;
        let docs = root
            .URLByAppendingPathComponent(&NSString::from_str("Documents"))
            .ok_or("无法定位 iCloud 容器的 Documents 目录")?;
        if let Some(p) = url_path(&docs) {
            std::fs::create_dir_all(&p).map_err(|e| format!("无法创建 iCloud 目录：{e}"))?;
        }
        Ok(docs)
    }

    fn file_url(container: &str, name: &str) -> Result<Retained<NSURL>, String> {
        check_name(name)?;
        documents(container)?
            .URLByAppendingPathComponent(&NSString::from_str(name))
            .ok_or_else(|| "无法定位 iCloud 文件".into())
    }

    pub fn status(container: &str) -> CloudStatus {
        match documents(container) {
            Ok(_) => CloudStatus { available: true, reason: String::new() },
            Err(reason) => CloudStatus { available: false, reason },
        }
    }

    fn modified_ms(path: &Path) -> f64 {
        std::fs::metadata(path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as f64)
            .unwrap_or(0.0)
    }

    /// iOS 16 及更早、以及部分 macOS 版本里，未下载的文件以 `.name.icloud` 占位。
    fn placeholder(path: &Path) -> Option<PathBuf> {
        let name = path.file_name()?.to_str()?;
        let p = path.with_file_name(format!(".{name}.icloud"));
        p.exists().then_some(p)
    }

    fn coordinated_read(url: &NSURL) -> Result<(String, f64), String> {
        let coordinator = NSFileCoordinator::initWithFilePresenter(NSFileCoordinator::alloc(), None);
        let result: RefCell<Option<Result<(String, f64), String>>> = RefCell::new(None);
        let block = RcBlock::new(|u: NonNull<NSURL>| {
            // SAFETY: 协调器在回调期间保证这个 URL 有效。
            let u = unsafe { u.as_ref() };
            let r = match url_path(u) {
                Some(p) => std::fs::read_to_string(&p).map(|t| (t, modified_ms(&p))).map_err(|e| format!("读取 iCloud 文件失败：{e}")),
                None => Err("iCloud 文件路径无效".into()),
            };
            *result.borrow_mut() = Some(r);
        });
        let mut error: Option<Retained<NSError>> = None;
        coordinator.coordinateReadingItemAtURL_options_error_byAccessor(url, NSFileCoordinatorReadingOptions::empty(), Some(&mut error), &block);
        if let Some(e) = error {
            return Err(format!("读取 iCloud 文件失败：{}", err_text(&e)));
        }
        drop(block);
        result.into_inner().unwrap_or_else(|| Err("读取 iCloud 文件失败：没有得到文件".into()))
    }

    fn conflict_texts(url: &NSURL) -> Vec<String> {
        let Some(versions) = NSFileVersion::unresolvedConflictVersionsOfItemAtURL(url) else { return Vec::new() };
        versions
            .iter()
            .filter_map(|v| url_path(&v.URL()))
            .filter_map(|p| std::fs::read_to_string(p).ok())
            .collect()
    }

    pub fn read(container: &str, name: &str) -> Result<CloudFile, String> {
        let url = file_url(container, name)?;
        let path = url_path(&url).ok_or("iCloud 文件路径无效")?;
        let fm = NSFileManager::defaultManager();
        let empty = |state: &str| CloudFile { state: state.into(), text: String::new(), modified: 0.0, conflicts: Vec::new() };

        if !path.exists() {
            if placeholder(&path).is_some() {
                let _ = fm.startDownloadingUbiquitousItemAtURL_error(&url);
                return Ok(empty("downloading"));
            }
            return Ok(empty("missing"));
        }
        // 已下载时是空操作；数据还在云端（dataless）时开始下载，协调读取会等它下完。
        let _ = fm.startDownloadingUbiquitousItemAtURL_error(&url);
        let (text, modified) = coordinated_read(&url)?;
        Ok(CloudFile { state: "ok".into(), text, modified, conflicts: conflict_texts(&url) })
    }

    pub fn write(container: &str, name: &str, text: &str, resolve_conflicts: bool) -> Result<(), String> {
        let url = file_url(container, name)?;
        let coordinator = NSFileCoordinator::initWithFilePresenter(NSFileCoordinator::alloc(), None);
        let result: RefCell<Option<Result<(), String>>> = RefCell::new(None);
        let block = RcBlock::new(|u: NonNull<NSURL>| {
            // SAFETY: 协调器在回调期间保证这个 URL 有效。
            let u = unsafe { u.as_ref() };
            let r = match url_path(u) {
                Some(p) => {
                    // 先写临时文件再改名，iCloud 不会上传半个文件。
                    let tmp = p.with_file_name(format!(".{}.tmp", p.file_name().and_then(|n| n.to_str()).unwrap_or("ledger")));
                    std::fs::write(&tmp, text)
                        .and_then(|_| std::fs::rename(&tmp, &p))
                        .map_err(|e| format!("写入 iCloud 文件失败：{e}"))
                }
                None => Err("iCloud 文件路径无效".into()),
            };
            *result.borrow_mut() = Some(r);
        });
        let mut error: Option<Retained<NSError>> = None;
        coordinator.coordinateWritingItemAtURL_options_error_byAccessor(&url, NSFileCoordinatorWritingOptions::ForReplacing, Some(&mut error), &block);
        if let Some(e) = error {
            return Err(format!("写入 iCloud 文件失败：{}", err_text(&e)));
        }
        drop(block);
        result.into_inner().unwrap_or_else(|| Err("写入 iCloud 文件失败：没有执行写入".into()))?;

        if resolve_conflicts {
            if let Some(versions) = NSFileVersion::unresolvedConflictVersionsOfItemAtURL(&url) {
                for v in versions.iter() {
                    v.setResolved(true);
                }
            }
            NSFileVersion::removeOtherVersionsOfItemAtURL_error(&url).map_err(|e| format!("清理 iCloud 冲突版本失败：{}", err_text(&e)))?;
        }
        Ok(())
    }
}

#[cfg(not(target_vendor = "apple"))]
mod imp {
    use super::{CloudFile, CloudStatus, check_name};

    const UNSUPPORTED: &str = "iCloud 只在 macOS 和 iOS 上可用";

    pub fn status(_container: &str) -> CloudStatus {
        CloudStatus { available: false, reason: UNSUPPORTED.into() }
    }
    pub fn read(_container: &str, name: &str) -> Result<CloudFile, String> {
        check_name(name)?;
        Err(UNSUPPORTED.into())
    }
    pub fn write(_container: &str, name: &str, _text: &str, _resolve: bool) -> Result<(), String> {
        check_name(name)?;
        Err(UNSUPPORTED.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_paths_outside_the_container() {
        assert!(check_name("ledger.json").is_ok());
        assert!(check_name("ledger-v1_2.json").is_ok());
        for bad in ["", "../x.json", "a/b.json", ".hidden", "x\\y", "名字.json"] {
            assert!(check_name(bad).is_err(), "{bad} should be rejected");
        }
    }

    /// 本机未登录 iCloud（或没有 entitlements）时，status 要给出原因而不是崩溃。
    #[test]
    fn status_reports_a_reason_when_unavailable() {
        let s = imp::status("iCloud.com.example.app");
        if !s.available {
            assert!(!s.reason.is_empty());
        }
    }
}
