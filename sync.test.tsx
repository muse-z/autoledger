import { expect, open, test } from "nsh/test";
import { CLOUD_FILE, CLOUD_SETTINGS_KEY } from "./cloud";
import { BOOK_KEY, type Book, decodeBook, emptyBook, type Entry, todayString } from "./ledger";
import { SYNC_META_KEY } from "./store";
import { decodeDoc, emptyMeta, encodeDoc, mergeBooks, stampChanges, type SyncMeta } from "./sync";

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

test("the sync file round-trips and rejects foreign or newer files", () => {
  const s = edit(base(), (b) => ({ ...b, entries: [E("x", 1)] }), 1000);
  const text = encodeDoc(s.book, s.meta, "dev-1", 5);
  const r = decodeDoc(text, (raw) => decodeBook(raw, null));
  expect("doc" in r && r.doc.book.entries[0].id).toBe("x");
  expect("doc" in r && r.doc.meta.stamps["e:x"]).toBe(1000);
  expect(decodeDoc("{nope", (raw) => decodeBook(raw, null))).toEqual({ error: "iCloud 上的账本文件已损坏" });
  expect("error" in decodeDoc(JSON.stringify({ app: "other" }), (raw) => decodeBook(raw, null))).toBe(true);
  const newer = decodeDoc(JSON.stringify({ ...JSON.parse(text), schema: 2 }), (raw) => decodeBook(raw, null));
  expect("error" in newer && newer.error).toContain("更新版本");
});

// ---------- 端到端：两台设备共用一个假的 iCloud ----------

interface FakeCloud {
  available: boolean;
  files: Record<string, { text: string; modified: number }>;
  conflicts: string[];
  writes: number;
}

function fakeICloud(cloud: FakeCloud) {
  let tick = 1;
  return {
    "icloud-native": {
      "ICloud.status": () => (cloud.available ? { available: true, reason: "" } : { available: false, reason: "没有登录 iCloud，或者关闭了 iCloud 云盘" }),
      "ICloud.read": (_c: string, name: string) => {
        const f = cloud.files[name];
        return f ? { state: "ok", text: f.text, modified: f.modified, conflicts: [...cloud.conflicts] } : { state: "missing", text: "", modified: 0, conflicts: [] };
      },
      "ICloud.write": (_c: string, name: string, text: string, resolve: boolean) => {
        cloud.files[name] = { text, modified: Date.now() + tick++ };
        cloud.writes++;
        if (resolve) cloud.conflicts = [];
      },
    },
  };
}

const syncOn = { [CLOUD_SETTINGS_KEY]: JSON.stringify({ enabled: true, deviceId: "dev-test", lastSyncAt: 0 }) };

test("two devices: an entry added on one appears on the other", async () => {
  const cloud: FakeCloud = { available: true, files: {}, conflicts: [], writes: 0 };
  const mac = await open("./App.tsx", { storage: syncOn, modules: fakeICloud(cloud) });
  await mac.waitUntil(() => cloud.writes > 0); // 第一次同步把本机账本传上去
  await mac.press("id:fab-add");
  await mac.type("id:amount", "38.5");
  await mac.press("id:save");
  await mac.waitUntil(() => JSON.parse(cloud.files[CLOUD_FILE].text).book.entries.length === 1, { timeout: 8000 });

  const phone = await open("./App.tsx", { storage: syncOn, modules: fakeICloud(cloud) });
  await phone.waitFor("-38.50");

  // 手机上删掉，Mac 上也消失
  const id = JSON.parse(cloud.files[CLOUD_FILE].text).book.entries[0].id;
  await phone.press(`id:entry-${id}`);
  await phone.press("id:delete-entry");
  await phone.press("id:confirm-delete");
  await phone.waitUntil(() => JSON.parse(cloud.files[CLOUD_FILE].text).book.entries.length === 0, { timeout: 8000 });
  await mac.press("id:tab-me");
  await mac.press("id:go-sync");
  await mac.press("id:cloud-sync-now");
  await mac.press("id:back");
  await mac.press("id:tab-home");
  expect(mac.texts()).not.toContain("-38.50");
});

test("iCloud conflict versions are merged and resolved", async () => {
  const mk = (entries: Entry[], stamp: number) => {
    const s = edit(base(), (b) => ({ ...b, entries }), stamp);
    return encodeDoc(s.book, s.meta, "other", stamp);
  };
  const cloud: FakeCloud = {
    available: true,
    files: { [CLOUD_FILE]: { text: mk([E("from-ipad", 100)], 1000), modified: 1 } },
    conflicts: [mk([E("from-iphone", 200)], 1100)],
    writes: 0,
  };
  const app = await open("./App.tsx", { storage: syncOn, modules: fakeICloud(cloud) });
  await app.waitUntil(() => cloud.writes > 0);
  const written = JSON.parse(cloud.files[CLOUD_FILE].text).book.entries.map((e: Entry) => e.id).sort();
  expect(written).toEqual(["from-ipad", "from-iphone"]);
  expect(cloud.conflicts.length).toBe(0);
  await app.waitFor("-1.00");
  expect(app.texts()).toContain("-2.00");
});

test("without iCloud the app works locally and says why sync is unavailable", async () => {
  const cloud: FakeCloud = { available: false, files: {}, conflicts: [], writes: 0 };
  const app = await open("./App.tsx", { storage: syncOn, modules: fakeICloud(cloud) });
  await app.press("id:tab-me");
  await app.press("id:go-sync");
  await app.waitFor("没有登录 iCloud，或者关闭了 iCloud 云盘");
  expect(cloud.writes).toBe(0);
});

test("turning sync on uploads the local book; turning it off stops syncing", async () => {
  const cloud: FakeCloud = { available: true, files: {}, conflicts: [], writes: 0 };
  const app = await open("./App.tsx", {
    storage: { [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries: [E("old", 500)] }) },
    modules: fakeICloud(cloud),
  });
  await app.press("id:tab-me");
  await app.press("id:go-sync");
  expect(app.texts()).toContain("未开启");
  await app.press("id:cloud-toggle");
  await app.waitUntil(() => cloud.writes === 1);
  expect(JSON.parse(cloud.files[CLOUD_FILE].text).book.entries[0].id).toBe("old");
  await app.waitFor("已同步 · 刚刚");
  await app.press("id:cloud-toggle");
  expect(app.texts()).toContain("未开启");
  expect(JSON.parse(app.storage()[CLOUD_SETTINGS_KEY]).enabled).toBe(false);
  // 关掉之后的本机修改不再上传，但照样打时间戳，下次开启时能正确合并。
  await app.press("id:back");
  await app.press("id:tab-home");
  await app.press("id:fab-add");
  await app.type("id:amount", "9");
  await app.press("id:save");
  await app.wait(3500);
  expect(cloud.writes).toBe(1);
  expect(Object.keys(JSON.parse(app.storage()[SYNC_META_KEY]).stamps).some((k) => k.startsWith("e:"))).toBe(true);
});

test("recurring bills catch up after the first sync, not twice", async () => {
  const rec = { id: "r1", kind: "expense", cents: 300000, category: "居住", note: "房租", accountId: "acc-cash", frequency: "monthly", nextDate: today, enabled: true };
  // 另一台设备已经补记过这一期并上传
  const other = edit(base(), (b) => ({ ...b, recurring: [{ ...rec, nextDate: "2999-01-01" } as never], entries: [E(`rec-r1-${today}`, 300000, { category: "居住", note: "房租", recurringId: "r1" })] }), 1000);
  const cloud: FakeCloud = { available: true, files: { [CLOUD_FILE]: { text: encodeDoc(other.book, other.meta, "ipad", 1000), modified: 1 } }, conflicts: [], writes: 0 };
  const app = await open("./App.tsx", {
    storage: { ...syncOn, [BOOK_KEY]: JSON.stringify({ ...emptyBook(), recurring: [rec] }) },
    modules: fakeICloud(cloud),
  });
  await app.waitFor("现金 · 房租");
  await app.wait(500);
  const entries = JSON.parse(app.storage()[BOOK_KEY]).entries;
  expect(entries.length).toBe(1);
});
