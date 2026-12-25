// 记账本的数据模型：纯函数，不依赖 UI，方便测试。

export type Kind = "expense" | "income";
export type TxKind = Kind | "transfer";

export interface Entry {
  id: string;
  kind: TxKind;
  /** 金额，单位：分（整数，避免浮点误差），总是正数。 */
  cents: number;
  /** 分类名；转账为空串。 */
  category: string;
  note: string;
  needsCategory?: boolean;
  /** 日期 YYYY-MM-DD。 */
  date: string;
  /** 交易发生的时刻（本地时间）HH:MM:SS，原文只到分钟时为 HH:MM；不知道就不填。 */
  time?: string;
  /** 支付来源：这笔钱是通过什么付的（和账户不同：微信里用储蓄卡付，账户是储蓄卡，来源是微信）。 */
  channel?: Channel;
  createdAt: number;
  /** 账户（转账时为转出账户）。 */
  accountId: string;
  /** 转账的转入账户。 */
  toAccountId?: string;
  tags: string[];
  /** 从邮件导入时，邮件的键（用于去重）。 */
  source?: string;
  /** 由周期账单生成时，周期账单的 id。 */
  recurringId?: string;
}

export type Channel = "alipay" | "wechat" | "unionpay" | "card" | "other";

export const CHANNELS: { value: Channel; label: string }[] = [
  { value: "alipay", label: "支付宝" },
  { value: "wechat", label: "微信" },
  { value: "unionpay", label: "云闪付" },
  { value: "card", label: "银行卡" },
  { value: "other", label: "其他" },
];

export function isChannel(v: unknown): v is Channel {
  return CHANNELS.some((c) => c.value === v);
}

/** 支付来源的中文名；没有来源返回空串。 */
export function channelLabel(c: Channel | undefined): string {
  return CHANNELS.find((x) => x.value === c)?.label ?? "";
}

/** 从交易原文判断支付来源：提到支付宝、微信（财付通）、云闪付（银联）的按它算，否则是「其他」。 */
export function detectChannel(...texts: string[]): Channel {
  for (const t of texts) {
    if (/支付宝|alipay/i.test(t)) return "alipay";
    if (/微信|财付通|wechat|weixin|tenpay/i.test(t)) return "wechat";
    if (/云闪付|银联|unionpay/i.test(t)) return "unionpay";
  }
  return "other";
}

/** 时刻 HH:MM 或 HH:MM:SS（24 小时制）。 */
export function isTime(s: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(s);
}

/** 现在的本地时刻 HH:MM:SS。 */
export function timeString(now: Date = new Date()): string {
  return `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
}

/**
 * 一笔账的时刻。有记录的用记录的；老数据没有这个字段时，旧账本导入的和当天手动记的
 * 用 createdAt 换算（它们的 createdAt 就是交易或记账的那一刻）；邮件导入、周期账单、补记的不猜。
 */
export function entryTime(e: Entry): string {
  if (e.time) return e.time;
  if (e.recurringId || e.createdAt < 1e11) return "";
  if (e.source && !e.source.startsWith("legacy:")) return "";
  const at = new Date(e.createdAt);
  return todayString(at) === e.date ? timeString(at) : "";
}

/** 日期加时刻："2026-12-25 14:32:05"；没有时刻只有日期。 */
export function entryWhen(e: Entry): string {
  const t = entryTime(e);
  return t ? `${e.date} ${t}` : e.date;
}

export type AccountType = "cash" | "debit" | "credit" | "alipay" | "wechat" | "invest" | "other";

export const ACCOUNT_TYPES: { value: AccountType; label: string; icon: string }[] = [
  { value: "cash", label: "现金", icon: "banknote" },
  { value: "debit", label: "储蓄卡", icon: "credit-card" },
  { value: "credit", label: "信用卡", icon: "receipt" },
  { value: "alipay", label: "支付宝", icon: "qr-code" },
  { value: "wechat", label: "微信", icon: "message-circle" },
  { value: "invest", label: "投资", icon: "trending-up" },
  { value: "other", label: "其他", icon: "wallet" },
];

/** 账户类型的图标名。 */
export function accountTypeIcon(t: AccountType): string {
  return (ACCOUNT_TYPES.find((x) => x.value === t) ?? ACCOUNT_TYPES[ACCOUNT_TYPES.length - 1]).icon;
}

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  /** 初始余额（分），信用卡欠款为负数。 */
  initialCents: number;
  /** 归档后不在选择列表中出现，但历史记录保留。 */
  archived: boolean;
  /** 不计入净资产。 */
  excludeFromTotal: boolean;
}

export interface Category {
  name: string;
  kind: Kind;
  icon: string;
  archived: boolean;
}

export interface Budget {
  /** 每月总预算（分），0 表示不设。 */
  totalCents: number;
  /** 各支出分类每月预算（分）。 */
  categories: Record<string, number>;
}

export type Frequency = "daily" | "weekly" | "monthly" | "yearly";

export const FREQUENCIES: { value: Frequency; label: string }[] = [
  { value: "daily", label: "每天" },
  { value: "weekly", label: "每周" },
  { value: "monthly", label: "每月" },
  { value: "yearly", label: "每年" },
];

/** 周期账单：房租、订阅、工资等，到期自动记一笔。 */
export interface Recurring {
  id: string;
  kind: TxKind;
  cents: number;
  category: string;
  note: string;
  accountId: string;
  toAccountId?: string;
  frequency: Frequency;
  /** 下一次记账的日期 YYYY-MM-DD。 */
  nextDate: string;
  enabled: boolean;
}

export interface Book {
  version: 2;
  entries: Entry[];
  accounts: Account[];
  categories: Category[];
  budget: Budget;
  recurring: Recurring[];
}

export const DEFAULT_CATEGORIES: Category[] = [
  ["餐饮", "utensils"],
  ["交通", "train-front"],
  ["购物", "shopping-bag"],
  ["居住", "house"],
  ["日用", "shopping-basket"],
  ["娱乐", "gamepad-2"],
  ["通讯", "smartphone"],
  ["医疗", "pill"],
  ["学习", "book-open"],
  ["人情", "gift"],
  ["旅行", "plane"],
  ["其他", "package"],
]
  .map(([name, icon]): Category => ({ name, icon, kind: "expense", archived: false }))
  .concat(
    [
      ["工资", "briefcase"],
      ["奖金", "trophy"],
      ["理财", "trending-up"],
      ["兼职", "laptop"],
      ["红包", "hand-coins"],
      ["退款", "undo-2"],
      ["其他", "coins"],
    ].map(([name, icon]): Category => ({ name, icon, kind: "income", archived: false })),
  );

/** 兼容旧代码：各类型的默认分类名。 */
export const CATEGORIES: Record<Kind, string[]> = {
  expense: DEFAULT_CATEGORIES.filter((c) => c.kind === "expense").map((c) => c.name),
  income: DEFAULT_CATEGORIES.filter((c) => c.kind === "income").map((c) => c.name),
};

export const DEFAULT_ACCOUNT_ID = "acc-cash";

export function defaultAccounts(): Account[] {
  return [
    { id: DEFAULT_ACCOUNT_ID, name: "现金", type: "cash", initialCents: 0, archived: false, excludeFromTotal: false },
    { id: "acc-debit", name: "储蓄卡", type: "debit", initialCents: 0, archived: false, excludeFromTotal: false },
    { id: "acc-credit", name: "信用卡", type: "credit", initialCents: 0, archived: false, excludeFromTotal: false },
    { id: "acc-alipay", name: "支付宝", type: "alipay", initialCents: 0, archived: false, excludeFromTotal: false },
    { id: "acc-wechat", name: "微信", type: "wechat", initialCents: 0, archived: false, excludeFromTotal: false },
  ];
}

export function emptyBook(): Book {
  return {
    version: 2,
    entries: [],
    accounts: defaultAccounts(),
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    budget: { totalCents: 0, categories: {} },
    recurring: [],
  };
}

/** v1 只存账目数组；v2 存整本账。 */
export const STORAGE_KEY = "ledger.entries.v1";
export const BOOK_KEY = "ledger.book.v2";

/** 把用户输入的金额解析成分；非法或非正数返回 null。最多两位小数。 */
export function parseAmount(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [int, frac = ""] = t.split(".");
  const cents = Number(int) * 100 + Number((frac + "00").slice(0, 2));
  return cents > 0 && Number.isSafeInteger(cents) ? cents : null;
}

/** 分 → "1,234.50" */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const int = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (abs % 100).toString().padStart(2, "0");
  return `${sign}${int}.${frac}`;
}

/** 分 → 编辑框里的文字 "25.8" → "25.80"，整数不带小数。 */
export function centsToInput(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function todayString(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** 月份键 "YYYY-MM"。 */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${pad2((idx % 12) + 1)}`;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${y}年${m}月`;
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/** "2026-12-02" → "12月2日 周三"，今天/昨天特殊显示。 */
export function dayLabel(date: string, today: string = todayString()): string {
  const [y, m, d] = date.split("-").map(Number);
  const wd = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  if (date === today) return `今天 · ${wd}`;
  if (date === addDays(today, -1)) return `昨天 · ${wd}`;
  return `${m}月${d}日 ${wd}`;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return todayString(new Date(y, m - 1, d + days));
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}

/** 下一次日期；月末日期顺延到下个月的月末（1 月 31 日 → 2 月 28 日）。 */
export function nextOccurrence(date: string, f: Frequency, anchorDay?: number): string {
  const [y, m, d] = date.split("-").map(Number);
  if (f === "daily") return addDays(date, 1);
  if (f === "weekly") return addDays(date, 7);
  const months = f === "monthly" ? 1 : 12;
  const target = shiftMonth(`${y}-${pad2(m)}`, months);
  const day = Math.min(anchorDay ?? d, daysInMonth(target));
  return `${target}-${pad2(day)}`;
}

export function entriesOfMonth(entries: readonly Entry[], month: string): Entry[] {
  return sortEntries(entries.filter((e) => monthOf(e.date) === month));
}

export function sortEntries(entries: readonly Entry[]): Entry[] {
  // 同一天里按时刻从晚到早；有一边没有时刻就按记录的先后。
  return [...entries].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    const ta = entryTime(a), tb = entryTime(b);
    if (ta && tb && ta !== tb) return ta < tb ? 1 : -1;
    return b.createdAt - a.createdAt;
  });
}

export const isRefund = (e: Entry) => e.kind === "income" && (e.category === "退款" || e.tags.includes("退款"));

export interface Summary {
  refund: number;
  income: number;
  expense: number;
  balance: number;
}

/** 收支汇总；转账不算收入也不算支出。 */
export function summarize(entries: readonly Entry[]): Summary {
  let refund = 0;
  let income = 0;
  let expense = 0;
  for (const e of entries) {
    if (isRefund(e)) refund += e.cents;
    else if (e.kind === "income") income += e.cents;
    else if (e.kind === "expense") expense += e.cents;
  }
  return { income, expense, refund, balance: income + refund - expense };
}

export interface CategoryTotal {
  category: string;
  cents: number;
  count: number;
  /** 占该类型总额的比例 0..1 */
  share: number;
}

export function byCategory(entries: readonly Entry[], kind: Kind): CategoryTotal[] {
  const totals = new Map<string, { cents: number; count: number }>();
  let sum = 0;
  for (const e of entries) {
    if (isRefund(e) || e.kind !== kind) continue;
    const t = totals.get(e.category) ?? { cents: 0, count: 0 };
    t.cents += e.cents;
    t.count += 1;
    totals.set(e.category, t);
    sum += e.cents;
  }
  return [...totals.entries()]
    .map(([category, t]) => ({ category, cents: t.cents, count: t.count, share: sum ? t.cents / sum : 0 }))
    .sort((a, b) => b.cents - a.cents);
}

export interface DayGroup {
  refund: number;
  date: string;
  entries: Entry[];
  income: number;
  expense: number;
}

/** 按天分组（已按日期倒序）。 */
export function groupByDay(entries: readonly Entry[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const e of sortEntries(entries)) {
    let g = groups[groups.length - 1];
    if (!g || g.date !== e.date) {
      g = { date: e.date, entries: [], refund: 0, income: 0, expense: 0 };
      groups.push(g);
    }
    g.entries.push(e);
    if (isRefund(e)) g.refund += e.cents;
    else if (e.kind === "income") g.income += e.cents;
    else if (e.kind === "expense") g.expense += e.cents;
  }
  return groups;
}

export interface MonthTotal extends Summary {
  month: string;
}

/** 以 endMonth 结尾的连续 count 个月的收支。 */
export function monthlyTrend(entries: readonly Entry[], endMonth: string, count: number): MonthTotal[] {
  const months = Array.from({ length: count }, (_, i) => shiftMonth(endMonth, i - count + 1));
  const map = new Map(months.map((m) => [m, { month: m, refund: 0, income: 0, expense: 0, balance: 0 }]));
  for (const e of entries) {
    const t = map.get(monthOf(e.date));
    if (!t) continue;
    if (isRefund(e)) t.refund += e.cents;
    else if (e.kind === "income") t.income += e.cents;
    else if (e.kind === "expense") t.expense += e.cents;
  }
  for (const t of map.values()) t.balance = t.income + t.refund - t.expense;
  return months.map((m) => map.get(m)!);
}

/** 某月每天的支出（下标 0 为 1 日）。 */
export function dailyExpense(entries: readonly Entry[], month: string): number[] {
  const days = Array(daysInMonth(month)).fill(0);
  for (const e of entries) {
    if (e.kind === "expense" && monthOf(e.date) === month) days[Number(e.date.slice(8, 10)) - 1] += e.cents;
  }
  return days;
}

/** 各账户当前余额（分）。 */
export function accountBalances(accounts: readonly Account[], entries: readonly Entry[]): Map<string, number> {
  const bal = new Map(accounts.map((a) => [a.id, a.initialCents]));
  const add = (id: string | undefined, delta: number) => {
    if (id && bal.has(id)) bal.set(id, bal.get(id)! + delta);
  };
  for (const e of entries) {
    if (e.kind === "income") add(e.accountId, e.cents);
    else if (e.kind === "expense") add(e.accountId, -e.cents);
    else {
      add(e.accountId, -e.cents);
      add(e.toAccountId, e.cents);
    }
  }
  return bal;
}

export interface NetWorth {
  assets: number;
  liabilities: number;
  net: number;
}

export function netWorth(accounts: readonly Account[], balances: Map<string, number>): NetWorth {
  let assets = 0;
  let liabilities = 0;
  for (const a of accounts) {
    if (a.excludeFromTotal) continue;
    const b = balances.get(a.id) ?? 0;
    if (b >= 0) assets += b;
    else liabilities += -b;
  }
  return { assets, liabilities, net: assets - liabilities };
}

export interface BudgetLine {
  category: string | null;
  budget: number;
  spent: number;
  /** 已用比例，可能大于 1。 */
  ratio: number;
}

/** 本月预算使用情况：第一项为总预算（若设置），其后为各分类。 */
export function budgetStatus(budget: Budget, monthEntries: readonly Entry[]): BudgetLine[] {
  const spentBy = new Map(byCategory(monthEntries, "expense").map((c) => [c.category, c.cents]));
  const total = summarize(monthEntries).expense;
  const lines: BudgetLine[] = [];
  if (budget.totalCents > 0) lines.push({ category: null, budget: budget.totalCents, spent: total, ratio: total / budget.totalCents });
  for (const [category, cents] of Object.entries(budget.categories)) {
    if (cents <= 0) continue;
    const spent = spentBy.get(category) ?? 0;
    lines.push({ category, budget: cents, spent, ratio: spent / cents });
  }
  return lines;
}

export interface Filter {
  text: string;
  kind: TxKind | "all" | "refund";
  range?: {start:string; end:string; name:string};
  accountId: string | "all";
  category: string | "all";
  tag: string | "all";
}

export const EMPTY_FILTER: Filter = { text: "", kind: "all", accountId: "all", category: "all", tag: "all" };

export function isFilterActive(f: Filter): boolean {
  return !!f.range || f.text.trim() !== "" || f.kind !== "all" || f.accountId !== "all" || f.category !== "all" || f.tag !== "all";
}

/** 搜索：备注、分类、标签、金额（"25.8" 匹配 25.80）。 */
export function filterEntries(entries: readonly Entry[], f: Filter, accounts: readonly Account[] = []): Entry[] {
  const q = f.text.trim().toLowerCase();
  const qCents = parseAmount(q);
  const accName = new Map(accounts.map((a) => [a.id, a.name.toLowerCase()]));
  return entries.filter((e) => {
    if (f.range && (e.date < f.range.start || e.date > f.range.end)) return false;
    if (f.kind !== "all" && (isRefund(e) ? "refund" : e.kind) !== f.kind) return false;
    if (f.accountId !== "all" && e.accountId !== f.accountId && e.toAccountId !== f.accountId) return false;
    if (f.category !== "all" && e.category !== f.category) return false;
    if (f.tag !== "all" && !e.tags.includes(f.tag)) return false;
    if (!q) return true;
    if (qCents !== null && e.cents === qCents) return true;
    return (
      e.note.toLowerCase().includes(q) ||
      e.category.toLowerCase().includes(q) ||
      e.tags.some((t) => t.toLowerCase().includes(q)) ||
      (accName.get(e.accountId) ?? "").includes(q)
    );
  });
}

export function allTags(entries: readonly Entry[]): string[] {
  const set = new Set<string>();
  for (const e of entries) for (const t of e.tags) set.add(t);
  return [...set].sort((a, b) => a.localeCompare(b, "zh-CN"));
}

/** "#出差 #报销 早餐" → ["出差","报销"] */
export function parseTags(text: string): string[] {
  return [...new Set(text.split(/[\s,，#＃]+/).map((t) => t.trim()).filter(Boolean))].slice(0, 10);
}

/** 到期的周期账单生成账目，返回新账目和更新后的周期账单。 */
/**
 * 补记到期的周期账单。生成的记录 id 由周期账单和日期决定（`rec-<id>-<date>`），
 * 两台设备各自补记同一期时得到同一条记录，iCloud 同步后不会重复。
 */
export function runRecurring(recurring: readonly Recurring[], today: string, now: number): { entries: Entry[]; recurring: Recurring[] } {
  const out: Entry[] = [];
  const next = recurring.map((r) => {
    if (!r.enabled || !isDate(r.nextDate)) return r;
    let date = r.nextDate;
    const anchor = Number(r.nextDate.slice(8, 10));
    let guard = 0;
    while (date <= today && guard++ < 400) {
      out.push({
        id: recurringEntryId(r.id, date),
        kind: r.kind,
        cents: r.cents,
        category: r.kind === "transfer" ? "" : r.category,
        note: r.note,
        date,
        createdAt: now,
        accountId: r.accountId,
        toAccountId: r.kind === "transfer" ? r.toAccountId : undefined,
        tags: [],
        recurringId: r.id,
      });
      date = nextOccurrence(date, r.frequency, anchor);
    }
    return date === r.nextDate ? r : { ...r, nextDate: date };
  });
  return { entries: out, recurring: next };
}

export function recurringEntryId(recurringId: string, date: string): string {
  return `rec-${recurringId}-${date}`;
}

// ---------- 存储 ----------

function decodeEntry(e: any, accountIds: Set<string>): Entry | null {
  if (!e || typeof e.id !== "string") return null;
  if (e.kind !== "expense" && e.kind !== "income" && e.kind !== "transfer") return null;
  if (!Number.isSafeInteger(e.cents) || e.cents <= 0) return null;
  if (typeof e.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) return null;
  const accountId = typeof e.accountId === "string" && accountIds.has(e.accountId) ? e.accountId : DEFAULT_ACCOUNT_ID;
  const toAccountId = typeof e.toAccountId === "string" && accountIds.has(e.toAccountId) ? e.toAccountId : undefined;
  if (e.kind === "transfer" && !toAccountId) return null;
  return {
    id: e.id,
    kind: e.kind,
    cents: e.cents,
    category: e.kind === "transfer" ? "" : typeof e.category === "string" ? e.category : "其他",
    note: typeof e.note === "string" ? e.note : "",
    ...(e.needsCategory === true ? {needsCategory:true} : {}),
    ...(typeof e.time === "string" && isTime(e.time) ? { time: e.time } : {}),
    ...(isChannel(e.channel) ? { channel: e.channel } : {}),
    date: e.date,
    createdAt: Number(e.createdAt) || 0,
    accountId,
    toAccountId,
    tags: Array.isArray(e.tags) ? e.tags.filter((t: unknown) => typeof t === "string") : [],
    source: typeof e.source === "string" ? e.source : undefined,
    recurringId: typeof e.recurringId === "string" ? e.recurringId : undefined,
  };
}

/** 旧版（v1）只存账目数组，读出来迁成 v2。坏数据丢弃，不让应用崩溃。 */
export function decodeEntries(raw: string | null): Entry[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const ids = new Set(defaultAccounts().map((a) => a.id));
    return data.map((e) => decodeEntry(e, ids)).filter((e): e is Entry => e !== null);
  } catch {
    return [];
  }
}

/** 读出整本账：优先 v2；没有则从 v1 账目迁移；都没有则是空账本。 */
export function decodeBook(rawBook: string | null, rawV1: string | null): Book {
  const book = emptyBook();
  if (rawBook) {
    try {
      const b = JSON.parse(rawBook);
      if (Array.isArray(b.accounts) && b.accounts.length) {
        book.accounts = b.accounts
          .filter((a: any) => a && typeof a.id === "string" && typeof a.name === "string")
          .map((a: any): Account => ({
            id: a.id,
            name: a.name,
            type: ACCOUNT_TYPES.some((t) => t.value === a.type) ? a.type : "other",
            initialCents: Number.isSafeInteger(a.initialCents) ? a.initialCents : 0,
            archived: !!a.archived,
            excludeFromTotal: !!a.excludeFromTotal,
          }));
      }
      if (!book.accounts.some((a) => a.id === DEFAULT_ACCOUNT_ID)) book.accounts.unshift(defaultAccounts()[0]);
      if (Array.isArray(b.categories) && b.categories.length) {
        book.categories = b.categories
          .filter((c: any) => c && typeof c.name === "string" && (c.kind === "expense" || c.kind === "income"))
          .map((c: any): Category => ({ name: c.name, kind: c.kind, icon: typeof c.icon === "string" ? c.icon : "package", archived: !!c.archived }));
      }
      const ids = new Set(book.accounts.map((a) => a.id));
      if (Array.isArray(b.entries)) book.entries = b.entries.map((e: any) => decodeEntry(e, ids)).filter((e: Entry | null): e is Entry => e !== null);
      if (b.budget && typeof b.budget === "object") {
        book.budget = {
          totalCents: Number.isSafeInteger(b.budget.totalCents) ? b.budget.totalCents : 0,
          categories: Object.fromEntries(
            Object.entries(b.budget.categories ?? {}).filter(([, v]) => Number.isSafeInteger(v) && (v as number) > 0),
          ) as Record<string, number>,
        };
      }
      if (Array.isArray(b.recurring)) {
        book.recurring = b.recurring.filter(
          (r: any) => r && typeof r.id === "string" && Number.isSafeInteger(r.cents) && isDate(String(r.nextDate)) && ids.has(r.accountId),
        );
      }
      return book;
    } catch {
      // 落到 v1 迁移
    }
  }
  book.entries = decodeEntries(rawV1);
  // 旧数据里有、默认分类里没有的分类，补进来。
  for (const e of book.entries) {
    if (e.kind !== "transfer" && !book.categories.some((c) => c.kind === e.kind && c.name === e.category)) {
      book.categories.push({ name: e.category, kind: e.kind, icon: "package", archived: false });
    }
  }
  return book;
}

export function categoryIcon(categories: readonly Category[], kind: TxKind, name: string): string {
  if (kind === "transfer") return "arrow-left-right";
  return categories.find((c) => c.kind === kind && c.name === name)?.icon ?? "package";
}

// ---------- CSV ----------

const CSV_HEADER = ["日期", "类型", "金额", "分类", "账户", "转入账户", "备注", "标签", "时间", "支付来源"];
const KIND_TEXT: Record<TxKind, string> = { expense: "支出", income: "收入", transfer: "转账" };

function csvCell(s: string): string {
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(entries: readonly Entry[], accounts: readonly Account[]): string {
  const name = new Map(accounts.map((a) => [a.id, a.name]));
  const rows = sortEntries(entries)
    .reverse()
    .map((e) =>
      [e.date, KIND_TEXT[e.kind], (e.cents / 100).toFixed(2), e.category, name.get(e.accountId) ?? "", e.toAccountId ? name.get(e.toAccountId) ?? "" : "", e.note, e.tags.join(" "), entryTime(e), channelLabel(e.channel)]
        .map(csvCell)
        .join(","),
    );
  return [CSV_HEADER.join(","), ...rows].join("\n") + "\n";
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export interface CsvImport {
  entries: Entry[];
  newAccounts: Account[];
  newCategories: Category[];
  skipped: number;
}

/** 读本应用导出的 CSV（列：日期,类型,金额,分类,账户,转入账户,备注,标签,时间,支付来源；后两列可以没有）。缺的账户和分类会新建。 */
export function fromCsv(text: string, book: Pick<Book, "accounts" | "categories">, makeId: () => string, now: number): CsvImport {
  const rows = parseCsv(text);
  const header = rows[0]?.map((h) => h.trim()) ?? [];
  const col = (n: string) => header.indexOf(n);
  const [iDate, iKind, iAmt, iCat, iAcc, iTo, iNote, iTags, iTime, iChannel] = CSV_HEADER.map(col);
  const out: CsvImport = { entries: [], newAccounts: [], newCategories: [], skipped: 0 };
  if (iDate < 0 || iAmt < 0) {
    out.skipped = Math.max(0, rows.length - 1);
    return out;
  }
  const accounts = [...book.accounts];
  const categories = [...book.categories];
  const accountByName = (n: string): string => {
    const name = n.trim();
    if (!name) return DEFAULT_ACCOUNT_ID;
    let a = accounts.find((x) => x.name === name);
    if (!a) {
      a = { id: makeId(), name, type: "other", initialCents: 0, archived: false, excludeFromTotal: false };
      accounts.push(a);
      out.newAccounts.push(a);
    }
    return a.id;
  };
  for (const r of rows.slice(1)) {
    const get = (i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    const kindText = get(iKind);
    const kind: TxKind = kindText === "收入" || kindText === "income" ? "income" : kindText === "转账" || kindText === "transfer" ? "transfer" : "expense";
    const raw = get(iAmt).replace(/[,¥￥\s]/g, "");
    const cents = parseAmount(raw.replace(/^-/, ""));
    const date = get(iDate).replace(/\//g, "-").replace(/^(\d{4})-(\d)-/, "$1-0$2-").replace(/-(\d)$/, "-0$1");
    if (cents === null || !isDate(date)) {
      out.skipped++;
      continue;
    }
    const accountId = accountByName(get(iAcc));
    const toAccountId = kind === "transfer" ? accountByName(get(iTo)) : undefined;
    if (kind === "transfer" && toAccountId === accountId) {
      out.skipped++;
      continue;
    }
    let category = kind === "transfer" ? "" : get(iCat) || "其他";
    if (kind !== "transfer" && !categories.some((c) => c.kind === kind && c.name === category)) {
      const c: Category = { name: category, kind, icon: "package", archived: false };
      categories.push(c);
      out.newCategories.push(c);
    }
    const time = get(iTime);
    const channel = CHANNELS.find((c) => c.label === get(iChannel) || c.value === get(iChannel))?.value;
    out.entries.push({
      id: makeId(), kind, cents, category, note: get(iNote), date, createdAt: now, accountId, toAccountId, tags: parseTags(get(iTags)),
      ...(isTime(time) ? { time } : {}),
      ...(channel && kind !== "transfer" ? { channel } : {}),
    });
  }
  return out;
}

let counter = 0;
export function newId(): string {
  counter += 1;
  return `${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
