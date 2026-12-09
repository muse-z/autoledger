import { expect, open, test } from "nsh/test";
import { CLOUD_SETTINGS_KEY, CLOUD_SYNCED_KEY } from "./cloud";
import { BOOK_KEY, type Book, emptyBook, type Entry, todayString } from "./ledger";
import { SYNC_META_KEY } from "./store";
import { applyRemote, dirtyRecords, emptyMeta, markSynced, mergeBooks, stampChanges, type Synced, type SyncMeta, wireOf, type WireRecord } from "./sync";

const today = todayString();
const E = (id: string, cents: number, extra: Partial<Entry> = {}): Entry => ({
  id,
  kind: "expense",
  cents,
  category: "餐饮",
  note: "",
  date: today,
  createdAt: 1,
  accountId: "acc-cash",
  tags: [],
  ...extra,
});

/** 在一本账上做一次修改，并像 store 一样打时间戳。 */
function edit(s: { book: Book; meta: SyncMeta }, fn: (b: Book) => Book, now: number) {
  const next = fn(s.book);
  return { book: next, meta: stampChanges(s.book, next, s.meta, now) };
}
const base = () => ({ book: emptyBook(), meta: emptyMeta() });
const ids = (b: Book) => b.entries.map((e) => e.id).sort();

// ---------- 合并规则 ----------

test("merges entries added on two devices", () => {
  const a = edit(base(), (b) => ({ ...b, entries: [E("a1", 100)] }), 1000);
  const b = edit(base(), (b) => ({ ...b, entries: [E("b1", 200)] }), 2000);
  const m = mergeBooks([a, b]);
  expect(ids(m.book)).toEqual(["a1", "b1"]);
  // 顺序无关
  expect(JSON.stringify(mergeBooks([b, a]).book)).toBe(JSON.stringify(m.book));
});

test("the later edit of the same entry wins, whatever the merge order", () => {
  const shared = edit(base(), (b) => ({ ...b, entries: [E("x", 100)] }), 1000);
  const a = edit(shared, (b) => ({ ...b, entries: [E("x", 111)] }), 2000);
  const b = edit(shared, (b) => ({ ...b, entries: [E("x", 222)] }), 3000);
  expect(mergeBooks([a, b]).book.entries[0].cents).toBe(222);
  expect(mergeBooks([b, a]).book.entries[0].cents).toBe(222);
});

test("a deletion syncs, and a later edit resurrects", () => {
  const shared = edit(base(), (b) => ({ ...b, entries: [E("x", 100)] }), 1000);
  const deleted = edit(shared, (b) => ({ ...b, entries: [] }), 2000);
  expect(mergeBooks([shared, deleted]).book.entries.length).toBe(0);
  expect(mergeBooks([deleted, shared]).meta.tombstones["e:x"]).toBe(2000);
  const editedLater = edit(shared, (b) => ({ ...b, entries: [E("x", 300)] }), 3000);
  expect(mergeBooks([deleted, editedLater]).book.entries[0].cents).toBe(300);
});

test("ties are broken the same way on every device", () => {
  const a = edit(base(), (b) => ({ ...b, entries: [E("x", 1)] }), 5000);
  const b = edit(base(), (b) => ({ ...b, entries: [E("x", 2)] }), 5000);
  expect(mergeBooks([a, b]).book.entries[0].cents).toBe(mergeBooks([b, a]).book.entries[0].cents);
});

test("a slow clock still wins with a newer stamp after it has seen a newer one", () => {
  const fast = edit(base(), (b) => ({ ...b, entries: [E("x", 1)] }), 9_000_000);
  const merged = mergeBooks([base(), fast]);
  // 这台设备的时钟慢（1000），但它看过 9_000_000，新改动的时间戳会更大。
  const slow = edit(merged, (b) => ({ ...b, entries: [E("x", 2)] }), 1000);
  expect(slow.meta.stamps["e:x"]).toBeGreaterThan(9_000_000);
  expect(mergeBooks([fast, slow]).book.entries[0].cents).toBe(2);
});

test("budget lines and category order merge per item", () => {
  const a = edit(base(), (b) => ({ ...b, budget: { ...b.budget, totalCents: 500000 } }), 1000);
  const b = edit(base(), (b) => ({ ...b, budget: { ...b.budget, categories: { 餐饮: 80000 } } }), 2000);
  const m = mergeBooks([a, b]);
  expect(m.book.budget).toEqual({ totalCents: 500000, categories: { 餐饮: 80000 } });

  const moved = edit(base(), (bk) => ({ ...bk, categories: [bk.categories[1], bk.categories[0], ...bk.categories.slice(2)] }), 3000);
  expect(mergeBooks([base(), moved]).book.categories[0].name).toBe("交通");
});

test("an account deleted on one device but used on the other comes back", () => {
  const withAcc = edit(base(), (b) => ({ ...b, accounts: [...b.accounts, { id: "acc-x", name: "招行", type: "debit", initialCents: 0, archived: false, excludeFromTotal: false }] }), 1000);
  const deleted = edit(withAcc, (b) => ({ ...b, accounts: b.accounts.filter((a) => a.id !== "acc-x") }), 2000);
  const used = edit(withAcc, (b) => ({ ...b, entries: [E("e1", 100, { accountId: "acc-x" })] }), 1500);
  const m = mergeBooks([deleted, used]);
  expect(m.book.accounts.some((a) => a.id === "acc-x")).toBe(true);
  expect(m.book.entries.length).toBe(1);
  // 修复是确定的：反过来合并也一样
  expect(JSON.stringify(mergeBooks([used, deleted]).book)).toBe(JSON.stringify(m.book));
});

test("a category deleted on one device but used on the other comes back", () => {
  const deleted = edit(base(), (b) => ({ ...b, categories: b.categories.filter((c) => !(c.kind === "expense" && c.name === "娱乐")) }), 2000);
  const used = edit(base(), (b) => ({ ...b, entries: [E("e1", 100, { category: "娱乐" })] }), 1500);
  const m = mergeBooks([deleted, used]);
  expect(m.book.categories.some((c) => c.kind === "expense" && c.name === "娱乐")).toBe(true);
});

test("the same mail imported on two devices is kept once", () => {
  const a = edit(base(), (b) => ({ ...b, entries: [E("m-a", 3850, { source: "me@qq.com|INBOX|7|101" })] }), 1000);
  const b = edit(base(), (b) => ({ ...b, entries: [E("m-b", 3850, { source: "me@qq.com|INBOX|7|101" })] }), 1100);
  const m = mergeBooks([a, b]);
  expect(ids(m.book)).toEqual(["m-a"]);
  expect(m.meta.tombstones["e:m-b"]).toBeGreaterThan(0);
});

test("unchanged saves keep the same meta object (no needless writes)", () => {
  const s = edit(base(), (b) => ({ ...b, entries: [E("x", 1)] }), 1000);
  expect(stampChanges(s.book, { ...s.book }, s.meta, 2000)).toBe(s.meta);
});

// ---------- 与服务器交换记录 ----------

test("applyRemote takes newer server records and re-pushes newer local ones", () => {
  const local = edit(base(), (b) => ({ ...b, entries: [E("mine", 100), E("both", 1)] }), 5000);
  const incoming: WireRecord[] = [
    { key: "e:theirs", stamp: 3000, deleted: false, payload: JSON.stringify(E("theirs", 200)) },
    { key: "e:both", stamp: 4000, deleted: false, payload: JSON.stringify(E("both", 2)) }, // 本机 5000 更新
  ];
  const r = applyRemote(local, incoming);
  expect(r.changed).toBe(true);
  expect(ids(r.book)).toEqual(["both", "mine", "theirs"]);
  expect(r.book.entries.find((e) => e.id === "both")!.cents).toBe(1);
  expect(r.push).toEqual(["e:both"]);
});

test("applyRemote applies remote deletions and ignores malformed records", () => {
  const local = edit(base(), (b) => ({ ...b, entries: [E("x", 100)] }), 1000);
  const r = applyRemote(local, [
    { key: "e:x", stamp: 2000, deleted: true, payload: "" },
    { key: "e:bad", stamp: 3000, deleted: false, payload: "{not json" },
    { key: "e:worse", stamp: 3000, deleted: false, payload: JSON.stringify({ id: "worse", cents: "lots" }) },
  ]);
  expect(r.book.entries.length).toBe(0);
  expect(r.meta.tombstones["e:x"]).toBe(2000);
  expect(r.push).toEqual([]);
});

test("applyRemote with what the server already has changes nothing", () => {
  const local = edit(base(), (b) => ({ ...b, entries: [E("x", 100)] }), 1000);
  const same = [wireOf(local.book, local.meta, "e:x")!];
  const r = applyRemote(local, same);
  expect(r.changed).toBe(false);
  expect(r.push).toEqual([]);
});

test("dirtyRecords lists only what the server has not confirmed", () => {
  const s = edit(base(), (b) => ({ ...b, entries: [E("x", 100)] }), 1000);
  const all = dirtyRecords(s.book, s.meta, {});
  expect(all.some((r) => r.key === "e:x")).toBe(true);
  const synced: Synced = {};
  for (const r of all) markSynced(synced, r);
  expect(dirtyRecords(s.book, s.meta, synced)).toEqual([]);
  const del = edit(s, (b) => ({ ...b, entries: [] }), 2000);
  expect(dirtyRecords(del.book, del.meta, synced)).toEqual([{ key: "e:x", stamp: 2000, deleted: true, payload: "" }]);
});

// ---------- 端到端：几台设备共用一个模拟的 CloudKit ----------

interface Server {
  available: boolean;
  records: Map<string, { rec: WireRecord; tag: number; seq: number }>;
  seq: number;
  /** 服务器收到的保存次数。 */
  saves: number;
  /** 因 change tag 过期被拒的保存次数（CKError.serverRecordChanged）。 */
  conflicts: number;
  /** 下一次 fetch 报告的事件（模拟记录区被删、账号变化）。 */
  inject: { kind: string; reason: string }[];
}

const newServer = (): Server => ({ available: true, records: new Map(), seq: 0, saves: 0, conflicts: 0, inject: [] });

/** 一台设备上的 CKSyncEngine：记得每条记录的 change tag 和拉取进度，tag 过期时保存失败并返回服务器版本。 */
function device(server: Server) {
  const d = { fresh: true, token: 0, known: new Map<string, number>(), pending: new Map<string, WireRecord>() };
  const ev = (kind: string, records: WireRecord[] = [], reason = "") => ({ kind, records, reason, message: "" });
  return {
    "cloudkit-native": {
      "CloudKit.start": () => {
        if (!server.available) return { available: false, reason: "没有登录 iCloud。请在系统设置中登录 Apple ID 并打开 iCloud", fresh: false };
        const fresh = d.fresh;
        d.fresh = false;
        return { available: true, reason: "", fresh };
      },
      "CloudKit.enqueue": (records: WireRecord[]) => {
        for (const r of records) d.pending.set(r.key, r);
      },
      "CloudKit.fetch": () => {
        const out = [];
        for (const i of server.inject.splice(0)) out.push(ev(i.kind, [], i.reason));
        const changed = [...server.records.entries()].filter(([, x]) => x.seq > d.token);
        for (const [k, x] of changed) d.known.set(k, x.tag);
        d.token = server.seq;
        if (changed.length) out.push(ev("fetched", changed.map(([, x]) => x.rec)));
        return out;
      },
      "CloudKit.send": () => {
        const saved: WireRecord[] = [];
        const conflicts: WireRecord[] = [];
        for (const [k, r] of d.pending) {
          const cur = server.records.get(k);
          if (cur && cur.tag !== d.known.get(k)) {
            server.conflicts++;
            conflicts.push(cur.rec);
            d.known.set(k, cur.tag);
            continue;
          }
          const tag = (cur?.tag ?? 0) + 1;
          server.records.set(k, { rec: r, tag, seq: ++server.seq });
          d.known.set(k, tag);
          server.saves++;
          saved.push(r);
        }
        d.pending.clear();
        return [...(saved.length ? [ev("saved", saved)] : []), ...(conflicts.length ? [ev("conflict", conflicts)] : [])];
      },
      "CloudKit.stop": (forget: boolean) => {
        if (forget) {
          d.fresh = true;
          d.token = 0;
          d.known.clear();
        }
      },
    },
  };
}

const syncOn = { [CLOUD_SETTINGS_KEY]: JSON.stringify({ enabled: true, lastSyncAt: 0 }) };
const serverEntry = (s: Server, id: string) => {
  const x = s.records.get(`e:${id}`);
  return x && !x.rec.deleted ? (JSON.parse(x.rec.payload) as Entry) : undefined;
};
type App = Awaited<ReturnType<typeof open>>;
async function syncByHand(app: App) {
  await app.press("id:tab-me");
  await app.press("id:go-sync");
  await app.press("id:cloud-sync-now");
  await app.waitFor("已同步 · 刚刚");
  await app.press("id:back");
  await app.press("id:tab-home");
}

test("two devices: an entry added on one appears on the other; a deletion follows", async () => {
  const server = newServer();
  const mac = await open("./App.tsx", { storage: syncOn, modules: device(server) });
  await mac.waitUntil(() => server.saves > 0);
  await mac.press("id:fab-add");
  await mac.type("id:amount", "38.5");
  await mac.press("id:save");
  await mac.waitUntil(() => [...server.records.keys()].some((k) => k.startsWith("e:")), { timeout: 8000 });

  // 新设备先拉取，只上传和服务器不同的记录（这里一条都没有）。
  const savesBefore = server.saves;
  const phone = await open("./App.tsx", { storage: syncOn, modules: device(server) });
  await phone.waitFor("-38.50");
  await phone.wait(300);
  expect(server.saves).toBe(savesBefore);

  const key = [...server.records.keys()].find((k) => k.startsWith("e:"))!;
  await phone.press(`id:entry-${key.slice(2)}`);
  await phone.press("id:delete-entry");
  await phone.press("id:confirm-delete");
  await phone.waitUntil(() => server.records.get(key)!.rec.deleted, { timeout: 8000 });

  await syncByHand(mac);
  expect(mac.texts()).not.toContain("-38.50");
});

test("a conflict where this device has the newer edit: it re-sends and wins", async () => {
  const server = newServer();
  const x = E("x", 1000);
  const start = { ...syncOn, [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries: [x] }) };
  const a = await open("./App.tsx", { storage: start, modules: device(server) });
  await a.waitUntil(() => serverEntry(server, "x") !== undefined);
  const b = await open("./App.tsx", { storage: start, modules: device(server) });
  await b.waitFor("-10.00");

  // A 改成 20，B 随后改成 30；B 手里的版本已过期，保存时冲突，B 的更新，重传后服务器是 30。
  await a.press("id:entry-x");
  await a.clear("id:amount");
  await a.type("id:amount", "20");
  await a.press("id:save");
  await a.waitUntil(() => serverEntry(server, "x")?.cents === 2000, { timeout: 8000 });
  await b.press("id:entry-x");
  await b.clear("id:amount");
  await b.type("id:amount", "30");
  await b.press("id:save");
  await b.waitUntil(() => serverEntry(server, "x")?.cents === 3000, { timeout: 8000 });
  expect(server.conflicts).toBe(1);

  await syncByHand(a);
  expect(a.texts()).toContain("-30.00");
});

test("a conflict where the server has the newer edit: this device takes it", async () => {
  const server = newServer();
  const x = E("x", 1000);
  const start = { ...syncOn, [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries: [x] }) };
  const a = await open("./App.tsx", { storage: start, modules: device(server) });
  await a.waitUntil(() => serverEntry(server, "x") !== undefined);
  // B 的修改带着很早的时间戳（模拟离线时改的、时钟又慢），服务器上 A 的更新。
  const stale = { book: { ...emptyBook(), entries: [{ ...x, cents: 9900 }] }, meta: { stamps: { "e:x": 1 }, tombstones: {}, clock: 1 } };
  const b = await open("./App.tsx", {
    storage: { ...syncOn, [BOOK_KEY]: JSON.stringify(stale.book), "ledger.sync.v1": JSON.stringify(stale.meta) },
    modules: device(server),
  });
  await a.press("id:entry-x");
  await a.clear("id:amount");
  await a.type("id:amount", "20");
  await a.press("id:save");
  await a.waitUntil(() => serverEntry(server, "x")?.cents === 2000, { timeout: 8000 });
  await syncByHand(b);
  expect(b.texts()).toContain("-20.00");
  expect(serverEntry(server, "x")?.cents).toBe(2000);
  expect(server.conflicts).toBeGreaterThan(0);
});

test("without iCloud the app works locally and says why sync is unavailable", async () => {
  const server = { ...newServer(), available: false };
  const app = await open("./App.tsx", { storage: syncOn, modules: device(server) });
  await app.press("id:tab-me");
  await app.press("id:go-sync");
  await app.waitFor("没有登录 iCloud。请在系统设置中登录 Apple ID 并打开 iCloud");
  expect(server.saves).toBe(0);
});

test("iCloud data deleted in Settings: sync turns off and local data stays", async () => {
  const server = newServer();
  const app = await open("./App.tsx", { storage: { ...syncOn, [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries: [E("keep", 500)] }) }, modules: device(server) });
  await app.waitUntil(() => server.saves > 0);
  server.inject.push({ kind: "zoneDeleted", reason: "purged" });
  await app.press("id:tab-me");
  await app.press("id:go-sync");
  await app.press("id:cloud-sync-now");
  await app.waitFor("iCloud 中的记账数据已被删除，同步已关闭。本机数据保留，可以重新开启同步把它上传。");
  expect(JSON.parse(app.storage()[CLOUD_SETTINGS_KEY]).enabled).toBe(false);
  await app.press("id:back");
  await app.press("id:tab-home");
  expect(app.texts()).toContain("-5.00");
  expect(JSON.parse(app.storage()[CLOUD_SYNCED_KEY])).toEqual({});
});

test("switching iCloud accounts turns sync off instead of uploading into the other account", async () => {
  const server = newServer();
  const app = await open("./App.tsx", { storage: syncOn, modules: device(server) });
  await app.waitUntil(() => server.saves > 0);
  server.inject.push({ kind: "account", reason: "switchAccounts" });
  await app.press("id:tab-me");
  await app.press("id:go-sync");
  await app.press("id:cloud-sync-now");
  await app.waitFor("iCloud 换了账号，同步已关闭，避免把这本账传到另一个账号。确认后可以重新开启。");
});

test("changes made while sync is off are uploaded when it is turned back on", async () => {
  const server = newServer();
  const app = await open("./App.tsx", { storage: syncOn, modules: device(server) });
  await app.waitUntil(() => server.saves > 0);
  await app.press("id:tab-me");
  await app.press("id:go-sync");
  await app.press("id:cloud-toggle"); // 关
  await app.press("id:back");
  await app.press("id:tab-home");
  await app.press("id:fab-add");
  await app.type("id:amount", "9");
  await app.press("id:save");
  await app.wait(2500);
  expect([...server.records.keys()].some((k) => k.startsWith("e:"))).toBe(false);
  await app.press("id:tab-me");
  await app.press("id:go-sync");
  await app.press("id:cloud-toggle"); // 开
  await app.waitUntil(() => [...server.records.keys()].some((k) => k.startsWith("e:")), { timeout: 8000 });
});

test("recurring bills catch up after the first sync, not twice", async () => {
  const rec = { id: "r1", kind: "expense", cents: 300000, category: "居住", note: "房租", accountId: "acc-cash", frequency: "monthly", nextDate: today, enabled: true };
  // 另一台设备已经补记过这一期并上传
  const server = newServer();
  const other = edit(base(), (b) => ({ ...b, recurring: [{ ...rec, nextDate: "2999-01-01" } as never], entries: [E(`rec-r1-${today}`, 300000, { category: "居住", note: "房租", recurringId: "r1" })] }), 1000);
  for (const k of ["e:rec-r1-" + today, "r:r1"]) {
    server.records.set(k, { rec: wireOf(other.book, other.meta, k)!, tag: 1, seq: ++server.seq });
  }
  const app = await open("./App.tsx", {
    storage: { ...syncOn, [BOOK_KEY]: JSON.stringify({ ...emptyBook(), recurring: [rec] }) },
    modules: device(server),
  });
  await app.waitFor("现金 · 房租");
  await app.wait(500);
  expect(JSON.parse(app.storage()[BOOK_KEY]).entries.length).toBe(1);
});
