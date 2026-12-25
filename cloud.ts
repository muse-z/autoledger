import { Mail } from "mail-native";
import { applySuggestion } from "./proposals";
// iCloud 同步引擎（CloudKit）：决定什么时候同步，把 CloudKit 报告的事件交给 sync.ts 合并。
//
// CloudKit 本身在 ext/cloudkit-native（CKSyncEngine，私有数据库，记录区 Ledger）。
// 一次同步：拉取 → 合并进本机 → 上传本机与服务器不同的记录 → 处理冲突（本机更新的再传一次）。
// 时机（Mac）：启动时、本机改动后 2 秒（只上传）、每 60 秒、回到前台、手动「立即同步」。
// 时机（手机）：每次启动刷新一次；回到前台或一直开着时，距上次刷新超过 5 分钟再刷新；手动「立即同步」随时可以。
// 手机每次刷新后过几秒再读一次：系统只是「开始下载」iCloud Drive 里的新文件，第一次读到的可能还是旧的。

import { effect, lifecycle, signal, Storage, untracked } from "nsh";
import { createDrive } from "./drive";
import process from "process";
import { CloudKit, type CloudEvent } from "cloudkit-native";
import { type Store } from "./store";
import { applyRemote, dirtyRecords, markSynced, type Synced, type WireRecord } from "./sync";

/**
 * iCloud 容器 ID。必须和 nsh.json 的 macos/ios entitlements 里的容器一致，
 * 并在 Apple Developer 后台为应用 ID 开启 iCloud（CloudKit）并关联这个容器。
 */
export const CLOUD_CONTAINER = "iCloud.com.example.app";
export const CLOUD_SETTINGS_KEY = "ledger.cloud.v2";
/** 服务器上已确认的每条记录的版本（sync.ts 的 Synced）。 */
export const CLOUD_SYNCED_KEY = "ledger.cloud.synced.v2";

const DEBOUNCE_MS = 2000;
const INTERVAL_MS = 60_000;
/** 手机：距上次刷新超过这么久，回到前台（或一直开着）才再刷新。 */
export const PHONE_REFRESH_MS = 5 * 60_000;
/** 手机：刷新后隔这么久再读一次，接住刚下载完的新文件。 */
const PHONE_RECHECK_MS = 8_000;

/** 手机现在该不该自动刷新：这次启动还没刷新过（last 为 0），或距上次超过 5 分钟。 */
export function phoneRefreshDue(last: number, now: number): boolean {
  return !last || now - last > PHONE_REFRESH_MS;
}
/** 一次同步里，冲突后重传最多几轮。 */
const MAX_ROUNDS = 3;

export type CloudState = "off" | "checking" | "syncing" | "synced" | "unavailable" | "error";

export interface CloudSettings {
  enabled: boolean;
  lastSyncAt: number;
}

export type CloudSync = ReturnType<typeof createCloudSync>;

export function createCloudSync(store: Store) {
  const drive = createDrive(store);
  let classifying=false;
  const suggest = async () => {
    if (classifying || process.platform!=="macos" || !process.dataDir || !store.loaded()
      || !store.realEntries().some(e=>e.needsCategory)) return;
    classifying=true;
    try {
      await store.flush();
      const raw=await Mail.suggest();
      if(raw) {
        const next=applySuggestion(store.realBook(),store.meta(),JSON.parse(raw));
        if(next) await store.replaceRealEntry(next);
      }
    } catch { /* Pending flag stays in SQLite. Retry on the next tick. */ }
    finally { classifying=false; }
  };
  if(process.platform==="macos" && process.dataDir) {
    effect(()=>{ store.localRevision(); store.loaded(); void suggest(); });
    setInterval(()=>void suggest(),30000);
  }
  const enabled = signal(false);
  const state = signal<CloudState>("off");
  const message = signal("");
  const lastSyncAt = signal(0);
  let started = false;
  let synced: Synced = {};
  /** 冲突后本机赢了、要再传一次的键。 */
  let pushQueue = new Set<string>();
  let running: Promise<void> | null = null;
  let again: { fetch: boolean } | null = null;
  let debounce: number | undefined;

  const saveSettings = () => {
    const s: CloudSettings = { enabled: enabled(), lastSyncAt: lastSyncAt() };
    Storage.setItem(CLOUD_SETTINGS_KEY, JSON.stringify(s)).catch(() => {});
  };
  const saveSynced = () => Storage.setItem(CLOUD_SYNCED_KEY, JSON.stringify(synced)).catch(() => {});

  const set = (st: CloudState, text = "") => {
    state.set(st);
    message.set(text);
  };

  /** 关掉同步（账号变了、iCloud 数据被删了）。本机数据保留。 */
  const shutDown = (text: string) => {
    CloudKit.stop(true);
    started = false;
    synced = {};
    pushQueue = new Set();
    saveSynced();
    enabled.set(false);
    saveSettings();
    set("off", text);
  };

  /** 合并服务器来的记录，记下服务器版本，本机更新的排进重传。 */
  const takeRemote = (records: WireRecord[]) => {
    if (!records.length) return;
    const local = { book: store.realBook(), meta: store.meta() };
    const r = applyRemote(local, records);
    if (r.changed) store.applySynced(r.book, r.meta);
    for (const rec of records) markSynced(synced, rec);
    for (const k of r.push) pushQueue.add(k);
  };

  /** 处理一批事件；返回要显示的错误（没有则空）。 */
  const handle = (events: CloudEvent[]): string => {
    let problem = "";
    for (const e of events) {
      switch (e.kind) {
        case "fetched":
        case "conflict":
          takeRemote(e.records);
          break;
        case "saved":
          for (const rec of e.records) markSynced(synced, rec);
          break;
        case "zoneDeleted":
          shutDown(
            e.reason === "encryptedDataReset"
              ? "iCloud 的加密数据被重置，同步已关闭。本机数据保留，可以重新开启同步把它上传。"
              : "iCloud 中的记账数据已被删除，同步已关闭。本机数据保留，可以重新开启同步把它上传。",
          );
          return "";
        case "account":
          if (e.reason === "signOut") {
            shutDown("已退出 iCloud，同步已关闭。本机数据保留。");
            return "";
          }
          if (e.reason === "switchAccounts") {
            shutDown("iCloud 换了账号，同步已关闭，避免把这本账传到另一个账号。确认后可以重新开启。");
            return "";
          }
          break;
        case "failed":
          // 网络类错误引擎会重试，只在没有别的进展时提示。
          if (e.reason !== "retry" || !problem) problem = e.message;
          break;
        case "error":
          problem = e.message;
          break;
      }
    }
    return problem;
  };

  const upload = async (): Promise<string> => {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      await store.flush();
      const dirty = dirtyRecords(store.realBook(), store.meta(), synced, pushQueue);
      pushQueue = new Set();
      if (!dirty.length) return "";
      CloudKit.enqueue(dirty);
      const problem = handle(await CloudKit.send());
      if (problem || !enabled()) return problem;
      if (!pushQueue.size) return "";
    }
    return "";
  };

  const once = async (fetch: boolean) => {
    if (!enabled()) return;
    if (drive.active()) {
      if (!drive.linked()) return set("unavailable", "请选择 iCloud Drive 中的「我的账本」文件夹");
      set("syncing");
      await drive.sync();
      if (!enabled()) return;
      lastSyncAt.set(Date.now());
      saveSettings();
      return set("synced");
    }
    if (!started) {
      set("checking");
      const r = await CloudKit.start(CLOUD_CONTAINER, process.dataDir ?? "");
      if (!r.available) return set("unavailable", r.reason);
      started = true;
      if (r.fresh) {
        // 这个账号第一次在本机同步（或状态被重置）：服务器上有什么都不知道，先全部拉一遍。
        synced = {};
        fetch = true;
      }
    }
    set("syncing");
    let problem = "";
    if (fetch) problem = handle(await CloudKit.fetch());
    if (!enabled()) return;
    if (!problem) problem = await upload();
    await store.flush();
    saveSynced();
    if (!enabled()) return;
    if (problem) return set("error", problem);
    lastSyncAt.set(Date.now());
    saveSettings();
    set("synced");
  };

  const phone = process.platform === "ios" || process.platform === "android";
  /** 手机上一次自动刷新的时刻；每次启动从 0 开始，所以启动必刷新。 */
  let refreshedAt = 0;
  let recheck: ReturnType<typeof setTimeout> | undefined;
  /** 手机的自动刷新：记下时刻，刷新，过几秒再读一次。 */
  const refreshPhone = async () => {
    refreshedAt = Date.now();
    clearTimeout(recheck);
    await syncNow();
    recheck = setTimeout(() => {
      if (enabled() && lifecycle() === "active") void syncNow();
    }, PHONE_RECHECK_MS);
  };

  /** 同步一次（fetch 为假时只上传）；正在同步时，等这次结束再来一次。 */
  const syncNow = async (opts: { fetch?: boolean } = {}): Promise<void> => {
    const fetch = opts.fetch ?? true;
    if (running) {
      again = { fetch: fetch || !!again?.fetch };
      return running;
    }
    running = (async () => {
      let next: { fetch: boolean } | null = { fetch };
      while (next && enabled()) {
        again = null;
        try {
          await once(next.fetch);
        } catch (e) {
          set("error", String((e as Error)?.message ?? e));
        }
        next = again;
      }
    })();
    try {
      await running;
    } finally {
      running = null;
    }
  };

  const setEnabled = (on: boolean) => {
    enabled.set(on);
    saveSettings();
    if (on) {
      void syncNow();
    } else {
      clearTimeout(debounce);
      if (started) CloudKit.stop(false);
      started = false;
      set("off");
    }
  };

  /** 读设置；开着同步就先同步一次。返回后再补记周期账单。 */
  const start = async () => {
    await drive.init();
    const [raw, rawSynced] = await Promise.all([Storage.getItem(CLOUD_SETTINGS_KEY), Storage.getItem(CLOUD_SYNCED_KEY)]);
    try {
      const s = raw ? (JSON.parse(raw) as Partial<CloudSettings>) : {};
      enabled.set(!!s.enabled);
      lastSyncAt.set(Number.isFinite(s.lastSyncAt) ? (s.lastSyncAt as number) : 0);
      const parsed = rawSynced ? JSON.parse(rawSynced) : {};
      if (parsed && typeof parsed === "object") synced = parsed as Synced;
    } catch {
      // 设置损坏：当作没开
    }
    await store.ready;
    if (enabled()) await (phone ? refreshPhone() : syncNow());
  };

  // 本机改动后稍等再上传，连续记好几笔只传一次。
  effect(() => {
    const rev = store.localRevision();
    if (!rev || !untracked(enabled)) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => void syncNow({ fetch: false }), DEBOUNCE_MS);
  });
  // 回到前台时拉一次（另一台设备可能刚改过）。手机只在距上次刷新超过 5 分钟时拉。
  effect(() => {
    if (lifecycle() !== "active" || !untracked(enabled) || !untracked(store.loaded)) return;
    if (!phone) void syncNow();
    else if (phoneRefreshDue(refreshedAt, Date.now())) void refreshPhone();
  });
  setInterval(() => {
    // Mac 客户端持有账本写锁时，后台服务会让出同步，即使窗口不在前台。
    const desktopDrive = process.platform === "macos" && drive.active();
    if (!enabled() || !(desktopDrive || lifecycle() === "active")) return;
    // 手机一直开着：每分钟看一眼，满 5 分钟才刷新。
    if (!phone) void syncNow();
    else if (phoneRefreshDue(refreshedAt, Date.now())) void refreshPhone();
  }, INTERVAL_MS);

  return { drive, enabled, state, message, lastSyncAt, setEnabled, syncNow, start };
}

/** 给界面用的状态文字。 */
export function cloudStatusText(state: CloudState, message: string, lastSyncAt: number, now = Date.now()): string {
  switch (state) {
    case "off":
      return message || "未开启";
    case "checking":
      return "正在连接 iCloud…";
    case "syncing":
      return "正在同步…";
    case "unavailable":
      return message || "iCloud 不可用";
    case "error":
      return `同步失败：${message}`;
    case "synced":
      return lastSyncAt ? `已同步 · ${ago(lastSyncAt, now)}` : "已同步";
  }
}

function ago(t: number, now: number): string {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "刚刚";
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  const d = new Date(t);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
