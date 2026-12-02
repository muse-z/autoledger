// 记账本的数据模型：纯函数，不依赖 UI，方便测试。

export type Kind = "expense" | "income";

export interface Entry {
  id: string;
  kind: Kind;
  /** 金额，单位：分（整数，避免浮点误差）。 */
  cents: number;
  category: string;
  note: string;
  /** 日期 YYYY-MM-DD。 */
  date: string;
  createdAt: number;
  /** 从邮件导入时，邮件的键（用于去重）。 */
  source?: string;
}

export const CATEGORIES: Record<Kind, string[]> = {
  expense: ["餐饮", "交通", "购物", "居住", "娱乐", "医疗", "学习", "其他"],
  income: ["工资", "奖金", "理财", "兼职", "红包", "其他"],
};

export const STORAGE_KEY = "ledger.entries.v1";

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

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function todayString(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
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

export function entriesOfMonth(entries: readonly Entry[], month: string): Entry[] {
  return entries
    .filter((e) => monthOf(e.date) === month)
    .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));
}

export interface Summary {
  income: number;
  expense: number;
  balance: number;
}

export function summarize(entries: readonly Entry[]): Summary {
  let income = 0;
  let expense = 0;
  for (const e of entries) {
    if (e.kind === "income") income += e.cents;
    else expense += e.cents;
  }
  return { income, expense, balance: income - expense };
}

export interface CategoryTotal {
  category: string;
  cents: number;
  /** 占该类型总额的比例 0..1 */
  share: number;
}

export function byCategory(entries: readonly Entry[], kind: Kind): CategoryTotal[] {
  const totals = new Map<string, number>();
  let sum = 0;
  for (const e of entries) {
    if (e.kind !== kind) continue;
    totals.set(e.category, (totals.get(e.category) ?? 0) + e.cents);
    sum += e.cents;
  }
  return [...totals.entries()]
    .map(([category, cents]) => ({ category, cents, share: sum ? cents / sum : 0 }))
    .sort((a, b) => b.cents - a.cents);
}

/** 从存储读出的 JSON 解析成账目；坏数据丢弃，不让应用崩溃。 */
export function decodeEntries(raw: string | null): Entry[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data.filter(
      (e): e is Entry =>
        e &&
        typeof e.id === "string" &&
        (e.kind === "expense" || e.kind === "income") &&
        Number.isSafeInteger(e.cents) &&
        typeof e.category === "string" &&
        typeof e.date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(e.date),
    ).map((e) => ({
      ...e,
      note: typeof e.note === "string" ? e.note : "",
      createdAt: Number(e.createdAt) || 0,
      source: typeof e.source === "string" ? e.source : undefined,
    }));
  } catch {
    return [];
  }
}

let counter = 0;
export function newId(): string {
  counter += 1;
  return `${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
