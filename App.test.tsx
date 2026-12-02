import { expect, open, test } from "nsh/test";
import { byCategory, formatCents, parseAmount, shiftMonth, STORAGE_KEY, summarize, todayString } from "./ledger";

test("parses and formats amounts in cents", () => {
  expect(parseAmount("25.8")).toBe(2580);
  expect(parseAmount("0.01")).toBe(1);
  expect(parseAmount("0")).toBe(null);
  expect(parseAmount("1.234")).toBe(null);
  expect(parseAmount("abc")).toBe(null);
  expect(formatCents(123456789)).toBe("1,234,567.89");
  expect(formatCents(-50)).toBe("-0.50");
});

test("shifts months across years", () => {
  expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  expect(shiftMonth("2026-12", 1)).toBe("2027-01");
});

test("summarizes and groups by category", () => {
  const base = { note: "", date: "2026-12-01", createdAt: 0 };
  const es = [
    { ...base, id: "a", kind: "expense" as const, cents: 3000, category: "餐饮" },
    { ...base, id: "b", kind: "expense" as const, cents: 1000, category: "交通" },
    { ...base, id: "c", kind: "income" as const, cents: 10000, category: "工资" },
  ];
  expect(summarize(es)).toEqual({ income: 10000, expense: 4000, balance: 6000 });
  expect(byCategory(es, "expense").map((c) => c.category)).toEqual(["餐饮", "交通"]);
  expect(byCategory(es, "expense")[0].share).toBe(0.75);
});

test("records an expense and an income, persists, deletes", async () => {
  const app = await open("./App.tsx");
  expect(app.texts()).toContain("这个月还没有记录");

  await app.type("id:amount", "25.80");
  await app.press("id:cat-交通");
  await app.type("id:note", "地铁");
  await app.press("id:add");
  expect(app.texts()).toContain("交通 · 地铁");
  expect(app.texts()).toContain("-25.80");

  await app.press("id:kind-income");
  await app.type("id:amount", "1000");
  await app.press("id:add");
  expect(app.texts()).toContain("+1,000.00");
  expect(app.texts()).toContain("974.20");

  const stored = JSON.parse(app.storage()[STORAGE_KEY]);
  expect(stored.length).toBe(2);

  await app.press("label:删除 交通 25.80");
  expect(app.texts()).not.toContain("交通 · 地铁");
  expect(JSON.parse(app.storage()[STORAGE_KEY]).length).toBe(1);
});

test("rejects an invalid amount", async () => {
  const app = await open("./App.tsx");
  await app.type("id:amount", "abc");
  await app.press("id:add");
  expect(app.texts()).toContain("请输入大于 0 的金额，最多两位小数");
});

test("loads saved entries from storage", async () => {
  const entry = { id: "x", kind: "expense", cents: 9900, category: "购物", note: "耳机", date: todayString(), createdAt: 1 };
  const app = await open("./App.tsx", { storage: { [STORAGE_KEY]: JSON.stringify([entry]) } });
  expect(app.texts()).toContain("购物 · 耳机");
  expect(app.texts()).toContain("99.00");
});
