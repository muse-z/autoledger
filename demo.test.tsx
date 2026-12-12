import { expect, open, test } from "nsh/test";
import { DEMO_PREFIX, demoBook } from "./demo";
import { addDays, BOOK_KEY, emptyBook, type Entry, entriesOfMonth, summarize, todayString } from "./ledger";
import { DEMO_KEY } from "./store";

const today = todayString();
const mine: Entry = { id: "mine", kind: "expense", cents: 4200, category: "餐饮", note: "我的真实午饭", date: today, createdAt: 1, accountId: "acc-cash", tags: [] };
const realStorage = () => ({ [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries: [mine] }) });
const savedBook = (app: { storage(): Record<string, string> }) => JSON.parse(app.storage()[BOOK_KEY]);

test("the demo book covers six months up to today and nothing after", () => {
  const b = demoBook(today);
  expect(b.entries.length).toBeGreaterThan(300);
  expect(b.entries.every((e) => e.id.startsWith(DEMO_PREFIX) && e.date <= today)).toBe(true);
  expect(b.entries.some((e) => e.date === today)).toBe(true);
  expect(b.entries.some((e) => e.date === addDays(today, -1))).toBe(true);
  expect(b.entries.some((e) => e.kind === "transfer")).toBe(true);
  // 周期账单都在今天之后，打开时不会补记
  expect(b.recurring.every((r) => r.nextDate > today)).toBe(true);
  // 每个月都有工资和房租，结余为正
  const month = today.slice(0, 7);
  const s = summarize(entriesOfMonth(b.entries, month));
  expect(s.expense).toBeGreaterThan(0);
  expect(summarize(b.entries).balance).toBeGreaterThan(0);
  // 同一天生成的内容相同
  expect(JSON.stringify(demoBook(today))).toBe(JSON.stringify(b));
});

test("on the phone the switch in 我的 shows the demo and leaves the real book alone", async () => {
  const app = await open("./App.tsx", { platform: "ios", storage: realStorage() });
  await app.press("id:tab-home");
  await app.waitFor("现金 · 我的真实午饭");
  await app.press("id:tab-me");
  await app.press("id:demo-switch");
  await app.waitFor("id:demo-banner");
  expect(app.storage()[DEMO_KEY]).toBe("1");

  await app.press("id:tab-home");
  await app.waitFor("微信 · 咖啡和面包");
  expect(app.texts()).not.toContain("现金 · 我的真实午饭");

  // 演示里记一笔：只进演示账本
  await app.press("id:fab-add");
  await app.type("id:amount", "66");
  await app.type("id:note", "演示里记的一笔");
  await app.press("id:save");
  await app.waitFor("现金 · 演示里记的一笔");
  const saved = savedBook(app);
  expect(saved.entries.map((e: Entry) => e.id)).toEqual(["mine"]);

  // 退出演示：回到真实账本，演示里的修改丢掉
  await app.press("id:demo-off");
  await app.waitFor("现金 · 我的真实午饭");
  expect(app.texts()).not.toContain("现金 · 演示里记的一笔");
  expect(app.count("id:demo-banner")).toBe(0);
  expect(app.storage()[DEMO_KEY]).toBe("");
});

test("on the Mac the sidebar switch toggles the demo, and it stays on after a restart", async () => {
  const app = await open("./App.tsx", { platform: "macos", width: 1320, height: 820, storage: realStorage() });
  await app.waitFor("id:nav-home");
  await app.press("id:nav-home");
  await app.waitFor("我的真实午饭");
  await app.press("id:demo-switch");
  await app.waitFor("id:demo-banner");
  await app.waitFor("咖啡和面包");
  await app.press("id:nav-accounts");
  await app.waitFor("基金账户");
  expect(savedBook(app).entries.length).toBe(1);

  const again = await open("./App.tsx", { platform: "macos", width: 1320, height: 820, storage: app.storage() });
  await again.waitFor("id:demo-banner");
  await again.press("id:demo-switch");
  await again.press("id:nav-home");
  await again.waitFor("我的真实午饭");
  expect(again.count("id:demo-banner")).toBe(0);
});
