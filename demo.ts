// 演示数据：一本虚构的账本，用于截图和给别人演示。只放在内存里，不写入本机存储，也不参与 iCloud 同步。
// 同一天生成的内容相同（随机数由固定种子产生），到今天为止，不含未来日期。

import { addDays, type Book, type Channel, daysInMonth, emptyBook, type Entry, nextOccurrence, pad2, type Recurring, shiftMonth, type TxKind } from "./ledger";

/** 演示账目的 id 前缀，便于和真实数据区分。 */
export const DEMO_PREFIX = "demo-";

/** 生成截至 `today`（YYYY-MM-DD）的演示账本，覆盖最近 `months` 个月。 */
export function demoBook(today: string, months = 6): Book {
  let seed = 20261212;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  const between = (lo: number, hi: number) => Math.round((lo + rand() * (hi - lo)) / 10) * 10;

  const book = emptyBook();
  const initial: Record<string, number> = { "acc-cash": 80000, "acc-debit": 3200000, "acc-credit": 0, "acc-alipay": 450000, "acc-wechat": 120000 };
  book.accounts = book.accounts.map((a) => ({ ...a, initialCents: initial[a.id] ?? 0 }));
  book.accounts.push({ id: "acc-invest", name: "基金账户", type: "invest", initialCents: 5000000, archived: false, excludeFromTotal: false });

  const entries: Entry[] = [];
  let n = 0;
  const add = (date: string, kind: TxKind, cents: number, category: string, note: string, accountId: string, extra: Partial<Entry> = {}) => {
    if (date > today) return;
    n += 1;
    // 时刻按这笔账的性质给个合理的钟点；来源跟着付款账户走，刷信用卡的随机走微信、支付宝或直接刷卡。
    const hour = /午饭|简餐|外卖/.test(note) ? 12 : /咖啡/.test(note) ? 9 + Math.floor(rand() * 7) : /地铁/.test(note) ? pick([8, 9, 18, 19]) : /聚餐|火锅|晚饭|电影/.test(note) ? 18 + Math.floor(rand() * 4) : 8 + Math.floor(rand() * 14);
    const time = `${pad2(hour)}:${pad2(Math.floor(rand() * 60))}:${pad2(Math.floor(rand() * 60))}`;
    const channel: Channel | undefined = kind === "transfer" ? undefined : accountId === "acc-alipay" ? "alipay" : accountId === "acc-wechat" ? "wechat" : accountId === "acc-credit" ? pick(["wechat", "alipay", "card"] as const) : accountId === "acc-debit" ? "card" : "other";
    entries.push({ id: `${DEMO_PREFIX}${n}`, kind, cents, category: kind === "transfer" ? "" : category, note, date, time, ...(channel ? { channel } : {}), createdAt: n, accountId, tags: [], ...extra });
  };

  const startMonth = shiftMonth(today.slice(0, 7), -(months - 1));
  for (let i = 0; i < months; i++) {
    const month = shiftMonth(startMonth, i);
    const day = (d: number) => `${month}-${pad2(d)}`;
    add(day(1), "expense", 450000, "居住", "房租", "acc-debit", { recurringId: "demo-rent" });
    add(day(10), "income", 1850000, "工资", "工资", "acc-debit", { recurringId: "demo-salary" });
    add(day(12), "expense", 3000, "通讯", "手机话费", "acc-alipay", { recurringId: "demo-phone" });
    add(day(15), "expense", between(18000, 32000), "居住", "水电燃气", "acc-alipay");
    add(day(15), "expense", 2500, "娱乐", "视频会员", "acc-credit", { recurringId: "demo-video" });
    add(day(20), "transfer", 200000, "", "定投", "acc-debit", { toAccountId: "acc-invest" });
    add(day(22), "transfer", between(250000, 420000), "", "还信用卡", "acc-debit", { toAccountId: "acc-credit" });
    if (i % 3 === 2) add(day(25), "income", between(60000, 180000), "理财", "基金收益", "acc-invest");
    if (i === months - 3) add(day(18), "income", 1200000, "奖金", "季度奖金", "acc-debit");
    if (i === months - 4) add(day(8), "income", between(150000, 300000), "兼职", "设计外包", "acc-wechat");
    if (i === months - 2) {
      add(day(3), "expense", 268000, "旅行", "机票", "acc-credit", { tags: ["旅行"] });
      add(day(5), "expense", 156000, "旅行", "酒店 3 晚", "acc-credit", { tags: ["旅行"] });
      add(day(6), "expense", between(30000, 60000), "餐饮", "旅行吃饭", "acc-alipay", { tags: ["旅行"] });
    }
    if (i === months - 5) add(day(14), "expense", 52000, "人情", "朋友婚礼礼金", "acc-wechat");

    for (let d = 1; d <= daysInMonth(month); d++) {
      const date = day(d);
      const weekday = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, d).getDay();
      const workday = weekday >= 1 && weekday <= 5;
      if (workday) {
        add(date, "expense", between(1800, 3800), "餐饮", pick(["午饭", "公司楼下简餐", "外卖"]), pick(["acc-alipay", "acc-wechat"]));
        add(date, "expense", 400 + Math.floor(rand() * 3) * 100, "交通", "地铁", "acc-alipay");
        if (rand() < 0.45) add(date, "expense", between(1500, 3600), "餐饮", "咖啡", "acc-wechat");
      } else {
        if (rand() < 0.7) add(date, "expense", between(8000, 32000), "餐饮", pick(["和朋友聚餐", "火锅", "周末早午餐"]), "acc-credit");
        if (rand() < 0.4) add(date, "expense", between(4500, 12000), "娱乐", pick(["电影", "桌游", "展览门票"]), "acc-alipay");
        if (rand() < 0.5) add(date, "expense", between(6000, 26000), "日用", pick(["超市采购", "生鲜", "日用品"]), "acc-alipay");
      }
      if (rand() < 0.12) add(date, "expense", between(1800, 6500), "交通", "打车", "acc-alipay");
      if (rand() < 0.1) add(date, "expense", between(9000, 68000), "购物", pick(["衣服", "鞋子", "数码配件", "家居用品"]), "acc-credit");
      if (rand() < 0.04) add(date, "expense", between(3000, 18000), "医疗", "药店", "acc-alipay");
      if (rand() < 0.05) add(date, "expense", between(4000, 16000), "学习", pick(["买书", "网课"]), "acc-alipay");
      if (rand() < 0.03) add(date, "income", between(1000, 20000), "退款", "退货退款", "acc-alipay");
      if (rand() < 0.03) add(date, "income", between(2000, 20000), "红包", "红包", "acc-wechat");
    }
  }
  // 最近两天各补一笔，首页「今天」「昨天」不空。
  add(addDays(today, -1), "expense", 2800, "餐饮", "晚饭", "acc-wechat");
  add(today, "expense", 3200, "餐饮", "咖啡和面包", "acc-wechat");

  // 周期账单：下一次在今天之后，打开演示时不会自动补记。
  const after = (day: number) => {
    let date = `${today.slice(0, 7)}-${pad2(day)}`;
    while (date <= today) date = nextOccurrence(date, "monthly", day);
    return date;
  };
  const recurring: Recurring[] = [
    { id: "demo-rent", kind: "expense", cents: 450000, category: "居住", note: "房租", accountId: "acc-debit", frequency: "monthly", nextDate: after(1), enabled: true },
    { id: "demo-salary", kind: "income", cents: 1850000, category: "工资", note: "工资", accountId: "acc-debit", frequency: "monthly", nextDate: after(10), enabled: true },
    { id: "demo-phone", kind: "expense", cents: 3000, category: "通讯", note: "手机话费", accountId: "acc-alipay", frequency: "monthly", nextDate: after(12), enabled: true },
    { id: "demo-video", kind: "expense", cents: 2500, category: "娱乐", note: "视频会员", accountId: "acc-credit", frequency: "monthly", nextDate: after(15), enabled: true },
  ];

  return {
    ...book,
    entries,
    recurring,
    budget: { totalCents: 1200000, categories: { 餐饮: 300000, 购物: 150000, 娱乐: 80000, 日用: 100000, 交通: 60000 } },
  };
}
