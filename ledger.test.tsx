import { expect, test } from "nsh/test";
import {
  accountBalances,
  budgetStatus,
  byCategory,
  dailyExpense,
  decodeBook,
  defaultAccounts,
  type Entry,
  filterEntries,
  EMPTY_FILTER,
  formatCents,
  fromCsv,
  groupByDay,
  isDate,
  monthlyTrend,
  netWorth,
  nextOccurrence,
  parseAmount,
  parseCsv,
  parseTags,
  runRecurring,
  shiftMonth,
  summarize,
  toCsv,
} from "./ledger";

let n = 0;
const id = () => `id${++n}`;
const e = (over: Partial<Entry>): Entry => ({
  id: id(),
  kind: "expense",
  cents: 1000,
  category: "餐饮",
  note: "",
  date: "2026-12-01",
  createdAt: 0,
  accountId: "acc-cash",
  tags: [],
  ...over,
});

test("amounts and dates", () => {
  expect(parseAmount("25.8")).toBe(2580);
  expect(parseAmount("0")).toBe(null);
  expect(parseAmount("1.234")).toBe(null);
  expect(formatCents(123456789)).toBe("1,234,567.89");
  expect(formatCents(-50)).toBe("-0.50");
  expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  expect(isDate("2026-02-29")).toBe(false);
  expect(isDate("2028-02-29")).toBe(true);
  expect(nextOccurrence("2026-01-31", "monthly")).toBe("2026-02-28");
  expect(nextOccurrence("2026-02-28", "monthly", 31)).toBe("2026-03-31");
  expect(nextOccurrence("2026-12-30", "weekly")).toBe("2027-01-06");
  expect(nextOccurrence("2028-02-29", "yearly")).toBe("2029-02-28");
});

test("transfers move money between accounts but are not income or expense", () => {
  const accounts = defaultAccounts();
  const es = [
    e({ kind: "income", cents: 10000, category: "工资", accountId: "acc-debit" }),
    e({ kind: "expense", cents: 3000, accountId: "acc-credit" }),
    e({ kind: "transfer", cents: 3000, category: "", accountId: "acc-debit", toAccountId: "acc-credit" }),
  ];
  expect(summarize(es)).toEqual({ income: 10000, expense: 3000, refund: 0, balance: 7000 });
  const bal = accountBalances(accounts, es);
  expect(bal.get("acc-debit")).toBe(7000);
  expect(bal.get("acc-credit")).toBe(0);
  expect(netWorth(accounts, bal)).toEqual({ assets: 7000, liabilities: 0, net: 7000 });
  const withDebt = accountBalances([{ ...accounts[2], initialCents: -5000 }], es);
  expect(netWorth([{ ...accounts[2], initialCents: -5000 }], withDebt).liabilities).toBe(5000);
});

test("groups by day, trends, daily expense", () => {
  const es = [
    e({ date: "2026-12-01", cents: 100 }),
    e({ date: "2026-12-02", cents: 200 }),
    e({ date: "2026-12-02", cents: 50, kind: "income", category: "红包" }),
    e({ date: "2026-11-15", cents: 400 }),
  ];
  const g = groupByDay(es);
  expect(g.map((x) => x.date)).toEqual(["2026-12-02", "2026-12-01", "2026-11-15"]);
  expect(g[0]).toMatchObject({ expense: 200, income: 50 });
  const t = monthlyTrend(es, "2026-12", 3);
  expect(t.map((x) => [x.month, x.expense])).toEqual([["2026-10", 0], ["2026-11", 400], ["2026-12", 300]]);
  const d = dailyExpense(es, "2026-12");
  expect(d.length).toBe(31);
  expect(d[1]).toBe(200);
  expect(byCategory(es, "expense")[0]).toMatchObject({ category: "餐饮", cents: 700, count: 3 });
});

test("budgets", () => {
  const lines = budgetStatus({ totalCents: 1000, categories: { 餐饮: 500, 交通: 300 } }, [e({ cents: 600 }), e({ cents: 100, category: "交通" })]);
  expect(lines[0]).toMatchObject({ category: null, spent: 700, budget: 1000 });
  expect(lines.find((l) => l.category === "餐饮")?.ratio).toBe(1.2);
  expect(lines.find((l) => l.category === "交通")?.spent).toBe(100);
});

test("search and filter", () => {
  const es = [
    e({ note: "星巴克", tags: ["出差"] }),
    e({ note: "地铁", category: "交通", cents: 400, accountId: "acc-alipay" }),
    e({ kind: "transfer", category: "", accountId: "acc-debit", toAccountId: "acc-alipay", cents: 5000 }),
  ];
  expect(filterEntries(es, { ...EMPTY_FILTER, text: "星巴" }).length).toBe(1);
  expect(filterEntries(es, { ...EMPTY_FILTER, text: "4" }).length).toBe(1);
  expect(filterEntries(es, { ...EMPTY_FILTER, text: "出差" }).length).toBe(1);
  expect(filterEntries(es, { ...EMPTY_FILTER, accountId: "acc-alipay" }).length).toBe(2);
  expect(filterEntries(es, { ...EMPTY_FILTER, kind: "transfer" }).length).toBe(1);
  expect(filterEntries(es, { ...EMPTY_FILTER, category: "交通" }).length).toBe(1);
  expect(filterEntries(es, { ...EMPTY_FILTER, tag: "出差" }).length).toBe(1);
  expect(parseTags("#出差 #报销, 早餐 #出差")).toEqual(["出差", "报销", "早餐"]);
});

test("recurring bills catch up and keep the day of month", () => {
  const r = runRecurring(
    [{ id: "r1", kind: "expense", cents: 300000, category: "居住", note: "房租", accountId: "acc-debit", frequency: "monthly", nextDate: "2026-10-31", enabled: true }],
    "2026-12-02",
    1,
  );
  expect(r.entries.map((x) => x.date)).toEqual(["2026-10-31", "2026-11-30"]);
  // 同一期在任何设备上都得到同一个 id
  expect(r.entries.map((x) => x.id)).toEqual(["rec-r1-2026-10-31", "rec-r1-2026-11-30"]);
  expect(r.recurring[0].nextDate).toBe("2026-12-31");
  expect(r.entries[0]).toMatchObject({ recurringId: "r1", note: "房租", accountId: "acc-debit" });
  const paused = runRecurring([{ ...r.recurring[0], nextDate: "2026-01-01", enabled: false }], "2026-12-02", 1);
  expect(paused.entries.length).toBe(0);
});

test("CSV round trip with quotes, transfers and new accounts", () => {
  const accounts = defaultAccounts();
  const es = [
    e({ note: '他说"好吃", 下次再来', tags: ["朋友"] }),
    e({ kind: "transfer", category: "", accountId: "acc-debit", toAccountId: "acc-alipay", cents: 5000, date: "2026-12-02" }),
  ];
  const csv = toCsv(es, accounts);
  expect(parseCsv(csv)[1][6]).toBe('他说"好吃", 下次再来');
  const imp = fromCsv(csv, { accounts, categories: [] }, id, 1);
  expect(imp.skipped).toBe(0);
  expect(imp.entries.map((x) => [x.kind, x.cents, x.accountId, x.toAccountId ?? ""])).toEqual([
    ["expense", 1000, "acc-cash", ""],
    ["transfer", 5000, "acc-debit", "acc-alipay"],
  ]);
  expect(imp.entries[0].tags).toEqual(["朋友"]);
  expect(imp.newCategories.map((c) => c.name)).toEqual(["餐饮"]);
  const other = fromCsv("日期,类型,金额,分类,账户\n2026/1/5,支出,¥12.50,咖啡,招行卡\nbad,支出,1,x,y\n", { accounts, categories: [] }, id, 1);
  expect(other.entries[0]).toMatchObject({ date: "2026-01-05", cents: 1250, category: "咖啡" });
  expect(other.newAccounts.map((a) => a.name)).toEqual(["招行卡"]);
  expect(other.skipped).toBe(1);
});

test("migrates v1 entries into a v2 book", () => {
  const v1 = JSON.stringify([{ id: "a", kind: "expense", cents: 2580, category: "自定义", note: "x", date: "2026-12-01", createdAt: 1 }]);
  const b = decodeBook(null, v1);
  expect(b.entries[0]).toMatchObject({ accountId: "acc-cash", tags: [], category: "自定义" });
  expect(b.categories.some((c) => c.name === "自定义" && c.kind === "expense")).toBe(true);
  expect(b.accounts.length).toBe(5);
  const again = decodeBook(JSON.stringify(b), null);
  expect(again.entries.length).toBe(1);
  expect(decodeBook("{bad", null).entries).toEqual([]);
});
