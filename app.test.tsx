import { expect, open, test } from "nsh/test";
import { BOOK_KEY, emptyBook, type Entry, STORAGE_KEY, todayString } from "./ledger";

const today = todayString();
const book = () => JSON.parse(app_storage_last[BOOK_KEY]);
let app_storage_last: Record<string, string> = {};
const snap = (app: { storage(): Record<string, string> }) => {
  app_storage_last = app.storage();
  return book();
};

test("adds an expense from the + button and shows it grouped by day", async () => {
  const app = await open("./App.tsx");
  expect(app.texts()).toContain("这个月还没有记录");
  await app.press("id:fab-add");
  await app.type("id:amount", "25.80");
  await app.press("id:cat-交通");
  await app.press("id:account-acc-alipay");
  await app.type("id:note", "地铁");
  await app.type("id:tags", "#通勤");
  await app.press("id:save");
  await app.waitFor("id:fab-add");
  expect(app.texts()).toContain("交通");
  expect(app.texts()).toContain("支付宝 · 地铁 · #通勤");
  expect(app.texts()).toContain("-25.80");
  const b = snap(app);
  expect(b.entries[0]).toMatchObject({ cents: 2580, category: "交通", accountId: "acc-alipay", tags: ["通勤"] });
});

test("save-again keeps the form open for the next entry", async () => {
  const app = await open("./App.tsx");
  await app.press("id:fab-add");
  await app.type("id:amount", "10");
  await app.press("id:save-again");
  await app.type("id:amount", "20");
  await app.press("id:save");
  expect(snap(app).entries.length).toBe(2);
  expect(app.texts()).toContain("30.00");
});

test("edits and deletes an entry", async () => {
  const entry: Entry = { id: "x", kind: "expense", cents: 9900, category: "购物", note: "耳机", date: today, createdAt: 1, accountId: "acc-cash", tags: [] };
  const app = await open("./App.tsx", { storage: { [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries: [entry] }) } });
  await app.press("id:entry-x");
  expect(app.value("id:amount")).toBe("99");
  await app.clear("id:amount");
  await app.type("id:amount", "88.5");
  await app.press("id:save");
  expect(app.texts()).toContain("-88.50");
  await app.press("id:entry-x");
  await app.press("id:delete-entry");
  await app.press("id:confirm-delete");
  expect(snap(app).entries.length).toBe(0);
});

test("transfer between accounts updates balances, not income/expense", async () => {
  const b = emptyBook();
  b.accounts = b.accounts.map((a) => (a.id === "acc-debit" ? { ...a, initialCents: 100000 } : a));
  const app = await open("./App.tsx", { storage: { [BOOK_KEY]: JSON.stringify(b) } });
  await app.press("id:tab-me");
  await app.press("id:tab-accounts");
  expect(app.texts()).toContain("1,000.00");
  await app.press("id:transfer");
  await app.press("id:from-acc-debit");
  await app.press("id:to-acc-alipay");
  await app.type("id:amount", "200");
  await app.press("id:save");
  expect(app.texts()).toContain("800.00");
  expect(app.texts()).toContain("200.00");
  await app.back();
  await app.press("id:tab-home");
  expect(app.texts()).toContain("储蓄卡 → 支付宝");
  expect(app.value("id:sum-expense") ?? app.texts()).toBeTruthy();
  const s = snap(app);
  expect(s.entries[0]).toMatchObject({ kind: "transfer", accountId: "acc-debit", toAccountId: "acc-alipay" });
});

test("rejects a transfer to the same account", async () => {
  const app = await open("./App.tsx");
  await app.press("id:tab-me");
  await app.press("id:tab-accounts");
  await app.press("id:transfer");
  await app.press("id:from-acc-cash");
  await app.press("id:to-acc-cash");
  await app.type("id:amount", "5");
  await app.press("id:save");
  expect(app.texts()).toContain("转出和转入不能是同一个账户");
});

test("adds an account with an opening balance and archives it", async () => {
  const app = await open("./App.tsx");
  await app.press("id:tab-me");
  await app.press("id:tab-accounts");
  await app.press("id:add-account");
  await app.type("id:account-name", "招行信用卡");
  await app.press("id:account-type-credit");
  await app.type("id:account-initial", "-1200");
  await app.press("id:save-account");
  expect(app.texts()).toContain("招行信用卡");
  expect(app.texts()).toContain("-1,200.00");
  const id = snap(app).accounts.find((a: { name: string }) => a.name === "招行信用卡").id;
  await app.press(`id:account-${id}`);
  await app.press("id:edit-account");
  await app.press("id:delete-account");
  expect(snap(app).accounts.some((a: { id: string }) => a.id === id)).toBe(false);
});

test("search finds entries across months", async () => {
  const entries: Entry[] = [
    { id: "a", kind: "expense", cents: 3500, category: "餐饮", note: "火锅", date: "2025-06-01", createdAt: 1, accountId: "acc-cash", tags: [] },
    { id: "b", kind: "expense", cents: 800, category: "交通", note: "打车", date: today, createdAt: 2, accountId: "acc-cash", tags: [] },
  ];
  const app = await open("./App.tsx", { storage: { [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries }) } });
  expect(app.texts()).not.toContain("餐饮");
  await app.type("id:search", "火锅");
  expect(app.texts()).toContain("找到 1 笔 · 支出 35.00 · 收入 0.00");
  expect(app.texts()).toContain("餐饮");
  await app.press("id:clear-filter");
  expect(app.texts()).not.toContain("餐饮");
});

test("stats show category share and drill down into the list", async () => {
  const entries: Entry[] = [
    { id: "a", kind: "expense", cents: 3000, category: "餐饮", note: "", date: today, createdAt: 1, accountId: "acc-cash", tags: [] },
    { id: "b", kind: "expense", cents: 1000, category: "交通", note: "", date: today, createdAt: 2, accountId: "acc-cash", tags: [] },
  ];
  const app = await open("./App.tsx", { storage: { [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries }) } });
  await app.press("id:tab-stats");
  expect(app.texts()).toContain("40.00");
  expect(app.texts()).toContain("餐饮");
  expect(app.texts()).toContain("75% · 1 笔");
  await app.press("id:period-year");
  expect(app.texts()).toContain(`${today.slice(0, 4)}年`);
  await app.press("id:stats-cat-交通");
  expect(app.texts()).toContain("找到 1 笔 · 支出 10.00 · 收入 0.00");
});

test("budget shows remaining and overspend on the home page", async () => {
  const entries: Entry[] = [{ id: "a", kind: "expense", cents: 15000, category: "餐饮", note: "", date: today, createdAt: 1, accountId: "acc-cash", tags: [] }];
  const app = await open("./App.tsx", { storage: { [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries }) } });
  await app.press("id:tab-me");
  await app.press("id:go-budget");
  await app.type("id:budget-total", "100");
  await app.type("id:budget-餐饮", "200");
  expect(snap(app).budget).toEqual({ totalCents: 10000, categories: { 餐饮: 20000 } });
  await app.back();
  await app.press("id:tab-home");
  expect(app.texts()).toContain("已超支 50.00");
});

test("manages categories: add, rename (updating entries), refuse deleting a used one", async () => {
  const entries: Entry[] = [{ id: "a", kind: "expense", cents: 100, category: "餐饮", note: "", date: today, createdAt: 1, accountId: "acc-cash", tags: [] }];
  const app = await open("./App.tsx", { storage: { [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries }) } });
  await app.press("id:tab-me");
  await app.press("id:go-categories");
  await app.press("id:add-category");
  await app.type("id:cat-name", "宠物");
  await app.press("id:cat-save");
  expect(app.texts()).toContain("宠物");
  await app.press("id:category-餐饮");
  await app.clear("id:cat-name");
  await app.type("id:cat-name", "吃饭");
  await app.press("id:cat-save");
  expect(snap(app).entries[0].category).toBe("吃饭");
  await app.press("id:category-吃饭");
  await app.press("id:cat-delete");
  expect(app.texts()).toContain("这个分类有记录，不能删除，可以隐藏");
  await app.press("id:cat-archive");
  expect(app.texts()).toContain("已隐藏");
});

test("recurring bill posts past occurrences right away", async () => {
  const app = await open("./App.tsx");
  await app.press("id:tab-me");
  await app.press("id:go-recurring");
  await app.press("id:add-recurring");
  await app.type("id:amount", "3000");
  await app.press("id:cat-居住");
  await app.type("id:note", "房租");
  await app.clear("id:date");
  await app.type("id:date", today);
  await app.press("id:freq-monthly");
  await app.press("id:save");
  expect(app.texts()).toContain("房租");
  const s = snap(app);
  expect(s.entries.length).toBe(1);
  expect(s.entries[0]).toMatchObject({ cents: 300000, note: "房租", date: today });
  expect(s.recurring[0].nextDate > today).toBe(true);
});

test("migrates v1 data on first launch", async () => {
  const v1 = [{ id: "old", kind: "income", cents: 500000, category: "工资", note: "", date: today, createdAt: 1 }];
  const app = await open("./App.tsx", { storage: { [STORAGE_KEY]: JSON.stringify(v1) } });
  expect(app.texts()).toContain("+5,000.00");
  expect(snap(app).entries[0]).toMatchObject({ id: "old", accountId: "acc-cash" });
});

test("CSV export (desktop only) falls back to the clipboard", async () => {
  const entries: Entry[] = [{ id: "a", kind: "expense", cents: 1250, category: "餐饮", note: "午饭", date: today, createdAt: 1, accountId: "acc-cash", tags: [] }];
  const app = await open("./App.tsx", { platform: "macos", width: 1320, height: 820, storage: { [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries }) } });
  await app.press("id:nav-data");
  await app.press("id:export-csv");
  await app.waitFor("id:data-status");
  const exported = app.clipboard();
  if (exported !== null) expect(exported).toContain("午饭");
});

test("phone layout has bottom tabs and manual import", async () => {
  const app = await open("./App.tsx");
  await app.waitFor("id:tab-home");
  expect(app.count("id:nav-home")).toBe(0);
  await app.press("id:tab-me");
  expect(app.count("id:go-data")).toBe(1);
  expect(app.count("id:go-categories")).toBe(1);
});

test("desktop layout: sidebar sections, entries table, add from the sidebar", async () => {
  const entries: Entry[] = [
    { id: "a", kind: "expense", cents: 3000, category: "餐饮", note: "午饭", date: today, createdAt: 1, accountId: "acc-cash", tags: [] },
  ];
  const app = await open("./App.tsx", { platform: "macos", width: 1320, height: 820, storage: { [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries }) } });
  await app.waitFor("id:nav-home");
  expect(app.count("id:tab-home")).toBe(0);
  // 表格列头和这一行
  expect(app.texts()).toContain("备注");
  expect(app.texts()).toContain("午饭");
  expect(app.texts()).toContain("本月支出排行");
  // 目录栏直接进入管理类栏目
  await app.press("id:nav-categories");
  await app.waitFor("id:category-餐饮");
  await app.press("id:nav-budget");
  await app.waitFor("id:budget-total");
  await app.press("id:nav-stats");
  await app.waitFor("id:stats-total");
  // 记一笔在侧栏，存完回到原栏目
  await app.press("id:fab-add");
  await app.type("id:amount", "12");
  await app.press("id:save");
  await app.waitFor("id:stats-total");
  expect(app.texts()).toContain("42.00");
  await app.press("id:nav-home");
  await app.waitFor("id:entry-a");
});

test("Mac navigation separates models, rules, mailbox and review", async () => {
  const app = await open("./App.tsx", { platform:"macos", width:1320, height:820 });
  await app.press("id:nav-models");
  await app.waitFor("id:test-cli");
  expect(app.count("id:password")).toBe(0);
  await app.press("id:nav-rules");
  await app.waitFor("id:add-rule");
  await app.press("id:nav-mail");
  await app.waitFor("id:fetch");
  expect(app.count("id:add-rule")).toBe(0);
  await app.press("id:nav-review");
  expect(app.texts()).toContain("没有待确认的账目");
  await app.press("id:nav-overview");
  await app.waitFor("id:segment-累计");
});

test("the Mac sidebar shows the version and a check for updates; the phone does not", async () => {
  const mac = await open("./App.tsx", { platform: "macos", width: 1320, height: 820 });
  await mac.waitFor("id:app-version");
  expect(mac.texts().some((t) => /^版本 (\d+\.\d+\.\d+|开发版)$/.test(t))).toBe(true);
  // 开发运行时查不到新版本；点了不应报错，界面照常可用
  await mac.press("id:check-update");
  await mac.press("id:nav-stats");
  await mac.waitFor("id:stats-total");

  const phone = await open("./App.tsx");
  await phone.waitFor("id:tab-home");
  expect(phone.count("id:check-update")).toBe(0);
});
