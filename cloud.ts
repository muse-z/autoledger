// iCloud 同步引擎：决定什么时候同步、读 iCloud、合并、写回。
//
// iCloud 本身只是一个文件（ext/icloud-native）；合并规则在 sync.ts。
// 同步时机：启动时、本机改动后 3 秒、每 60 秒、应用回到前台、用户点「立即同步」。

import { effect, lifecycle, signal, Storage, untracked } from "nsh";
import { ICloud } from "icloud-native";
import { decodeBook } from "./ledger";
import { type Store } from "./store";
import { decodeDoc, encodeDoc, mergeBooks, sameState, type SyncDoc } from "./sync";

/**
 * iCloud 容器 ID。必须和 nsh.json 的 macos/ios entitlements 里的容器一致，
 * 并在 Apple Developer 后台为应用 ID 开启 iCloud（iCloud Documents）并关联这个容器。
 */
export const CLOUD_CONTAINER = "iCloud.com.example.app";
export const CLOUD_FILE = "ledger.json";
export const CLOUD_SETTINGS_KEY = "ledger.cloud.v1";

const DEBOUNCE_MS = 3000;
const INTERVAL_MS = 60_000;
const DOWNLOAD_RETRY_MS = 5000;

export type CloudState = "off" | "checking" | "syncing" | "synced" | "waiting" | "unavailable" | "error";

export interface CloudSettings {
  enabled: boolean;
  /** 本机的随机标识，写进 iCloud 文件便于排查是哪台设备写的。 */
  deviceId: string;
  lastSyncAt: number;
}

export type CloudSync = ReturnType<typeof createCloudSync>;

export function createCloudSync(store: Store) {
  const enabled = signal(false);
  const state = signal<CloudState>("off");
  const message = signal("");
  const lastSyncAt = signal(0);
  let deviceId = "";
  let running: Promise<void> | null = null;
  let again = false;
  let debounce: number | undefined;
  let retry: number | undefined;
  /** 上次同步时 iCloud 文件的修改时间和本机修改次数：都没变就不用合并。 */
  let seenRemote = -1;
  let seenRevision = -1;

  const saveSettings = () => {
    const s: CloudSettings = { enabled: enabled(), deviceId, lastSyncAt: lastSyncAt() };
    Storage.setItem(CLOUD_SETTINGS_KEY, JSON.stringify(s)).catch(() => {});
  };

  const fail = (st: CloudState, text: string) => {
    state.set(st);
    message.set(text);
  };

  const once = async () => {
    if (!enabled()) return;
    state.set(untracked(state) === "synced" ? "syncing" : "checking");
    const status = await ICloud.status(CLOUD_CONTAINER);
    if (!status.available) return fail("unavailable", status.reason || "iCloud 不可用");

    const file = await ICloud.read(CLOUD_CONTAINER, CLOUD_FILE);
    if (file.state === "downloading") {
      fail("waiting", "正在从 iCloud 下载账本…");
      clearTimeout(retry);
      retry = setTimeout(() => void syncNow(), DOWNLOAD_RETRY_MS);
      return;
    }
    const revision = untracked(store.localRevision);
    if (file.state === "ok" && file.modified === seenRemote && revision === seenRevision && !file.conflicts.length) {
      lastSyncAt.set(Date.now());
      saveSettings();
      return fail("synced", "");
    }

    state.set("syncing");
    const remote: SyncDoc[] = [];
    const problems: string[] = [];
    for (const text of file.state === "ok" ? [file.text, ...file.conflicts] : []) {
      const r = decodeDoc(text, (raw) => decodeBook(raw, null));
      if ("doc" in r) remote.push(r.doc);
      else problems.push(r.error);
    }
    if (file.state === "ok" && !remote.length) {
      // iCloud 上的文件读不懂：如果是新版本写的，不要覆盖它。
      if (problems.some((p) => p.includes("更新版本"))) return fail("error", problems[0]);
      // 损坏的文件先备份一份，再用本机数据重写。
      await ICloud.write(CLOUD_CONTAINER, `ledger.corrupt-${Date.now()}.json`, file.text, false);
    }

    // 合并放在所有 await 之后、同步进行：这期间本机不会再有改动被漏掉。
    const local = { book: store.book(), meta: store.meta() };
    const merged = mergeBooks([local, ...remote]);
    if (!sameState(merged, local)) store.applySynced(merged.book, merged.meta);

    const remoteMain = remote[0];
    const needWrite = !remoteMain || file.conflicts.length > 0 || !sameState(merged, remoteMain);
    if (needWrite) {
      await ICloud.write(CLOUD_CONTAINER, CLOUD_FILE, encodeDoc(merged.book, merged.meta, deviceId, Date.now()), file.conflicts.length > 0);
      // 写入后文件修改时间变了，下次读时再确认一次（便宜：内容相同就不会再写）。
      seenRemote = -1;
    } else {
      seenRemote = file.modified;
    }
    seenRevision = untracked(store.localRevision);
    lastSyncAt.set(Date.now());
    saveSettings();
    fail("synced", "");
  };

  /** 同步一次；正在同步时，等这次结束再来一次。 */
  const syncNow = async (): Promise<void> => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        try {
          await once();
        } catch (e) {
          fail("error", String((e as Error)?.message ?? e));
        }
      } while (again && enabled());
    })();
    try {
      await running;
    } finally {
      running = null;
    }
  };

  const setEnabled = (on: boolean) => {
    enabled.set(on);
    if (!on) {
      clearTimeout(retry);
      fail("off", "");
    }
    saveSettings();
    if (on) void syncNow();
  };

  /** 读设置；开着同步就先同步一次。返回后再补记周期账单。 */
  const start = async () => {
    const raw = await Storage.getItem(CLOUD_SETTINGS_KEY);
    try {
      const s = raw ? (JSON.parse(raw) as Partial<CloudSettings>) : {};
      enabled.set(!!s.enabled);
      deviceId = typeof s.deviceId === "string" && s.deviceId ? s.deviceId : "";
      lastSyncAt.set(Number.isFinite(s.lastSyncAt) ? (s.lastSyncAt as number) : 0);
    } catch {
      // 设置损坏：当作没开
    }
    if (!deviceId) {
      deviceId = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      saveSettings();
    }
    await store.ready;
    if (enabled()) await syncNow();
  };

  // 本机改动后稍等再同步，连续记好几笔只传一次。
  effect(() => {
    const rev = store.localRevision();
    if (!rev || !enabled()) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => void syncNow(), DEBOUNCE_MS);
  });
  // 回到前台时拉一次（另一台设备可能刚改过）。
  effect(() => {
    if (lifecycle() === "active" && untracked(enabled) && untracked(store.loaded)) void syncNow();
  });
  setInterval(() => {
    if (enabled() && lifecycle() === "active") void syncNow();
  }, INTERVAL_MS);

  return { enabled, state, message, lastSyncAt, setEnabled, syncNow, start };
}

/** 给界面用的状态文字。 */
export function cloudStatusText(state: CloudState, message: string, lastSyncAt: number, now = Date.now()): string {
  switch (state) {
    case "off":
      return "未开启";
    case "checking":
      return "正在连接 iCloud…";
    case "syncing":
      return "正在同步…";
    case "waiting":
      return message || "正在从 iCloud 下载…";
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
