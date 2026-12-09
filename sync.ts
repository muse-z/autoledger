// iCloud 同步的合并逻辑：纯函数，不碰 iCloud、不碰界面，全部可以在测试里跑。
//
// 模型：账本拆成一条条「记录」（一笔账、一个账户、一个分类、一条周期账单、一项预算、排序），
// 每条记录带一个修改时间戳；删除留下墓碑（只有时间戳）。两份账本合并时，每条记录取时间戳最大的一方
// （同一时刻：删除优先；都没删则按内容比较取一个），所以任意设备、任意顺序合并都会得到同一个结果。
//
// 存储动作不需要关心同步：store 每次保存时调用 stampChanges，比较前后两本账，给变了的记录打时间戳。

import { type Account, type Book, type Category, DEFAULT_ACCOUNT_ID, defaultAccounts, type Entry, type Recurring } from "./ledger";

export interface SyncMeta {
  /** 记录键 → 最后修改时间（毫秒）。没有的键视为 0（同步前就存在的数据）。 */
  stamps: Record<string, number>;
  /** 已删除的记录键 → 删除时间。 */
  tombstones: Record<string, number>;
  /** 见过的最大时间戳。新时间戳总比它大，避免某台设备时钟偏慢时改动被忽略。 */
  clock: number;
}

/** 写到 iCloud 的文件。 */
export interface SyncDoc {
  app: "autoledger";
  schema: 1;
  book: Book;
  meta: SyncMeta;
  /** 最后写入的设备（仅供排查）。 */
  device: string;
  writtenAt: number;
}

export const emptyMeta = (): SyncMeta => ({ stamps: {}, tombstones: {}, clock: 0 });

// ---------- 记录 ----------

const BUDGET_TOTAL = "budget:total";
const ORDER_ACCOUNTS = "order:accounts";
const ORDER_CATEGORIES = "order:categories";

const categoryKey = (c: { kind: string; name: string }) => `${c.kind}:${c.name}`;

/** 把账本拆成 记录键 → 值。值保持原对象引用，没改的记录比较时可以直接用 ===。 */
export function recordsOf(book: Book): Map<string, unknown> {
  const m = new Map<string, unknown>();
  for (const e of book.entries) m.set(`e:${e.id}`, e);
  for (const a of book.accounts) m.set(`a:${a.id}`, a);
  for (const c of book.categories) m.set(`c:${categoryKey(c)}`, c);
  for (const r of book.recurring) m.set(`r:${r.id}`, r);
  m.set(BUDGET_TOTAL, book.budget.totalCents);
  for (const [name, cents] of Object.entries(book.budget.categories)) m.set(`budget:cat:${name}`, cents);
  m.set(ORDER_ACCOUNTS, book.accounts.map((a) => a.id));
  m.set(ORDER_CATEGORIES, book.categories.map(categoryKey));
  return m;
}

/** 由记录还原账本。 */
export function bookFromRecords(records: Map<string, unknown>): Book {
  const entries: Entry[] = [];
  const accounts = new Map<string, Account>();
  const categories = new Map<string, Category>();
  const recurring: Recurring[] = [];
  const budgetCats: Record<string, number> = {};
  for (const [k, v] of records) {
    if (k.startsWith("e:")) entries.push(v as Entry);
    else if (k.startsWith("a:")) accounts.set(k.slice(2), v as Account);
    else if (k.startsWith("c:")) categories.set(k.slice(2), v as Category);
    else if (k.startsWith("r:")) recurring.push(v as Recurring);
    else if (k.startsWith("budget:cat:")) budgetCats[k.slice("budget:cat:".length)] = v as number;
  }
  const ordered = <T>(map: Map<string, T>, order: unknown): T[] => {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const key of Array.isArray(order) ? (order as string[]) : []) {
      const item = map.get(key);
      if (item !== undefined && !seen.has(key)) {
        seen.add(key);
        out.push(item);
      }
    }
    // 排序表里没有的（另一台设备新加的）按键排在后面，保证各设备一致。
    for (const key of [...map.keys()].sort()) if (!seen.has(key)) out.push(map.get(key)!);
    return out;
  };
  entries.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  recurring.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const total = records.get(BUDGET_TOTAL);
  return {
    version: 2,
    entries,
    accounts: ordered(accounts, records.get(ORDER_ACCOUNTS)),
    categories: ordered(categories, records.get(ORDER_CATEGORIES)),
    budget: { totalCents: typeof total === "number" ? total : 0, categories: budgetCats },
    recurring,
  };
}

/** 稳定的 JSON：对象键排序，用来比较内容和打破平局。 */
export function canonical(v: unknown): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const keys = Object.keys(v as object)
    .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
}

const same = (a: unknown, b: unknown) => a === b || canonical(a) === canonical(b);

// ---------- 本地修改 ----------

export function nextStamp(meta: SyncMeta, now: number): number {
  return Math.max(now, meta.clock + 1);
}

/** 比较保存前后两本账，给新增、修改的记录打时间戳，给删除的记录留墓碑。 */
export function stampChanges(prev: Book, next: Book, meta: SyncMeta, now: number): SyncMeta {
  const a = recordsOf(prev);
  const b = recordsOf(next);
  let stamps: Record<string, number> | null = null;
  let tombstones: Record<string, number> | null = null;
  const t = nextStamp(meta, now);
  for (const [k, v] of b) {
    if (a.has(k) && same(a.get(k), v)) continue;
    stamps ??= { ...meta.stamps };
    tombstones ??= { ...meta.tombstones };
    stamps[k] = t;
    delete tombstones[k];
  }
  for (const k of a.keys()) {
    if (b.has(k)) continue;
    stamps ??= { ...meta.stamps };
    tombstones ??= { ...meta.tombstones };
    delete stamps[k];
    tombstones[k] = t;
  }
  if (!stamps) return meta;
  return { stamps, tombstones: tombstones!, clock: t };
}

// ---------- 合并 ----------

interface Side {
  records: Map<string, unknown>;
  meta: SyncMeta;
}

interface Pick {
  t: number;
  alive: boolean;
  value?: unknown;
  json?: string;
}

/** 同一键的两个候选里选一个：时间大的赢；同时：删除赢；都在：内容大的赢（确定性的平局规则）。 */
function better(a: Pick, b: Pick): Pick {
  if (a.t !== b.t) return a.t > b.t ? a : b;
  if (a.alive !== b.alive) return a.alive ? b : a;
  if (!a.alive) return a;
  a.json ??= canonical(a.value);
  b.json ??= canonical(b.value);
  return a.json >= b.json ? a : b;
}

function candidates(side: Side, k: string): Pick[] {
  const out: Pick[] = [];
  if (side.records.has(k)) out.push({ t: side.meta.stamps[k] ?? 0, alive: true, value: side.records.get(k) });
  if (side.meta.tombstones[k] !== undefined) out.push({ t: side.meta.tombstones[k], alive: false });
  return out;
}

export interface MergeResult {
  book: Book;
  meta: SyncMeta;
}

/** 合并任意多份账本（本机、iCloud 上的、iCloud 的冲突版本），结果与顺序无关。 */
export function mergeBooks(sides: { book: Book; meta: SyncMeta }[]): MergeResult {
  const all: Side[] = sides.map((s) => ({ records: recordsOf(s.book), meta: s.meta }));
  const keys = new Set<string>();
  for (const s of all) {
    for (const k of s.records.keys()) keys.add(k);
    for (const k of Object.keys(s.meta.tombstones)) keys.add(k);
  }
  const records = new Map<string, unknown>();
  const stamps: Record<string, number> = {};
  const tombstones: Record<string, number> = {};
  let clock = 0;
  for (const s of all) clock = Math.max(clock, s.meta.clock);
  for (const k of keys) {
    let win: Pick | null = null;
    for (const s of all) for (const c of candidates(s, k)) win = win ? better(win, c) : c;
    if (!win) continue;
    clock = Math.max(clock, win.t);
    if (win.alive) {
      records.set(k, win.value);
      if (win.t) stamps[k] = win.t;
    } else {
      tombstones[k] = win.t;
    }
  }
  repair(records, stamps, tombstones, all);
  return { book: bookFromRecords(records), meta: { stamps, tombstones, clock } };
}

/** 把一条记录救回来（被删了但还有记录引用它），时间戳压过墓碑，各设备做同样的修复。 */
function revive(k: string, value: unknown, records: Map<string, unknown>, stamps: Record<string, number>, tombstones: Record<string, number>) {
  const t = (tombstones[k] ?? 0) + 1;
  delete tombstones[k];
  records.set(k, value);
  stamps[k] = Math.max(stamps[k] ?? 0, t);
}

/** 找任一方还留着的这条记录的值（取时间戳最大的）。 */
function lastKnown(k: string, all: Side[]): unknown {
  let best: { t: number; v: unknown } | null = null;
  for (const s of all) {
    if (!s.records.has(k)) continue;
    const t = s.meta.stamps[k] ?? 0;
    if (!best || t > best.t) best = { t, v: s.records.get(k) };
  }
  return best?.v;
}

/**
 * 合并后修复跨记录的约束：
 * - 默认账户必须在；
 * - 被账目或周期账单引用的账户、分类不能消失（一台设备删了，另一台同时在用）；
 * - 两台设备从同一封邮件各导入了一笔：只留一笔。
 */
function repair(records: Map<string, unknown>, stamps: Record<string, number>, tombstones: Record<string, number>, all: Side[]) {
  const defaultKey = `a:${DEFAULT_ACCOUNT_ID}`;
  if (!records.has(defaultKey)) revive(defaultKey, lastKnown(defaultKey, all) ?? defaultAccounts()[0], records, stamps, tombstones);

  const users: (Entry | Recurring)[] = [];
  for (const [k, v] of records) if (k.startsWith("e:") || k.startsWith("r:")) users.push(v as Entry | Recurring);

  for (const u of users) {
    for (const id of [u.accountId, u.toAccountId]) {
      if (!id) continue;
      const k = `a:${id}`;
      if (records.has(k)) continue;
      const v = lastKnown(k, all);
      if (v) revive(k, v, records, stamps, tombstones);
    }
    if (u.kind !== "transfer" && u.category) {
      const k = `c:${u.kind}:${u.category}`;
      if (!records.has(k)) {
        const v: Category = (lastKnown(k, all) as Category | undefined) ?? { name: u.category, kind: u.kind, icon: "package", archived: false };
        revive(k, v, records, stamps, tombstones);
      }
    }
  }

  // 同一封邮件导入的多笔：留 id 最小的一笔。
  const bySource = new Map<string, string[]>();
  for (const [k, v] of records) {
    if (!k.startsWith("e:")) continue;
    const src = (v as Entry).source;
    if (src) bySource.set(src, [...(bySource.get(src) ?? []), k]);
  }
  for (const ks of bySource.values()) {
    if (ks.length < 2) continue;
    ks.sort();
    for (const k of ks.slice(1)) {
      tombstones[k] = (stamps[k] ?? 0) + 1;
      delete stamps[k];
      records.delete(k);
    }
  }
}

/** 两份 账本 + 元数据 是否相同（决定要不要写回）。 */
export function sameState(a: MergeResult, b: MergeResult): boolean {
  return canonical(recordsToObject(recordsOf(a.book))) === canonical(recordsToObject(recordsOf(b.book))) && canonical(a.meta) === canonical(b.meta);
}

function recordsToObject(m: Map<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(m);
}

// ---------- 文件 ----------

export function encodeDoc(book: Book, meta: SyncMeta, device: string, now: number): string {
  const doc: SyncDoc = { app: "autoledger", schema: 1, book, meta, device, writtenAt: now };
  return JSON.stringify(doc);
}

/** 解析 iCloud 上的文件；不是本应用的文件、或来自更新版本的格式时返回错误。 */
export function decodeDoc(text: string, decodeBook: (raw: string) => Book): { doc: SyncDoc } | { error: string } {
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: "iCloud 上的账本文件已损坏" };
  }
  if (!parsed || parsed.app !== "autoledger" || !parsed.book) return { error: "iCloud 上的文件不是记账本的数据" };
  if (typeof parsed.schema !== "number" || parsed.schema > 1) return { error: "iCloud 上的账本来自更新版本的记账本，请先升级这台设备上的应用" };
  const m = parsed.meta ?? {};
  const meta: SyncMeta = {
    stamps: numberMap(m.stamps),
    tombstones: numberMap(m.tombstones),
    clock: Number.isFinite(m.clock) ? m.clock : 0,
  };
  return {
    doc: {
      app: "autoledger",
      schema: 1,
      book: decodeBook(JSON.stringify(parsed.book)),
      meta,
      device: typeof parsed.device === "string" ? parsed.device : "",
      writtenAt: Number.isFinite(parsed.writtenAt) ? parsed.writtenAt : 0,
    },
  };
}

function numberMap(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (v && typeof v === "object") for (const [k, n] of Object.entries(v)) if (typeof n === "number" && Number.isFinite(n)) out[k] = n;
  return out;
}
