// iCloud（CloudKit）同步的合并逻辑：纯函数，不碰 CloudKit、不碰界面，全部可以在测试里跑。
//
// 模型：账本拆成一条条「记录」（一笔账、一个账户、一个分类、一条周期账单、一项预算、排序），
// 每条记录带一个修改时间戳；删除留下墓碑（只有时间戳）。两份账本合并时，每条记录取时间戳最大的一方
// （同一时刻：删除优先；都没删则按内容比较取一个），所以任意设备、任意顺序合并都会得到同一个结果。
//
// 存储动作不需要关心同步：store 每次保存时调用 stampChanges，比较前后两本账，给变了的记录打时间戳。
// 每条记录就是 CloudKit 里的一条 CKRecord（见 ext/cloudkit-native）：内容 JSON + 时间戳 + 删除标记（软删除）。

import { type Account, type Book, type Category, DEFAULT_ACCOUNT_ID, defaultAccounts, type Entry, type Recurring } from "./ledger";

export interface SyncMeta {
  /** 记录键 → 最后修改时间（毫秒）。没有的键视为 0（同步前就存在的数据）。 */
  stamps: Record<string, number>;
  /** 已删除的记录键 → 删除时间。 */
  tombstones: Record<string, number>;
  /** 见过的最大时间戳。新时间戳总比它大，避免某台设备时钟偏慢时改动被忽略。 */
  clock: number;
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

interface Merged {
  records: Map<string, unknown>;
  stamps: Record<string, number>;
  tombstones: Record<string, number>;
  clock: number;
  /** 合并后修复动过的键（要重新上传）。 */
  repaired: Set<string>;
}

function mergeSides(all: Side[]): Merged {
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
  const repaired = repair(records, stamps, tombstones, all);
  for (const k of repaired) clock = Math.max(clock, stamps[k] ?? 0, tombstones[k] ?? 0);
  return { records, stamps, tombstones, clock, repaired };
}

/** 合并任意多份账本，结果与顺序无关。 */
export function mergeBooks(sides: { book: Book; meta: SyncMeta }[]): MergeResult {
  const m = mergeSides(sides.map((s) => ({ records: recordsOf(s.book), meta: s.meta })));
  return { book: bookFromRecords(m.records), meta: { stamps: m.stamps, tombstones: m.tombstones, clock: m.clock } };
}

/** 把一条记录救回来（被删了但还有记录引用它），时间戳压过墓碑，各设备做同样的修复。 */
function revive(k: string, value: unknown, records: Map<string, unknown>, stamps: Record<string, number>, tombstones: Record<string, number>, touched: Set<string>) {
  touched.add(k);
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
function repair(records: Map<string, unknown>, stamps: Record<string, number>, tombstones: Record<string, number>, all: Side[]): Set<string> {
  const touched = new Set<string>();
  const defaultKey = `a:${DEFAULT_ACCOUNT_ID}`;
  if (!records.has(defaultKey)) revive(defaultKey, lastKnown(defaultKey, all) ?? defaultAccounts()[0], records, stamps, tombstones, touched);

  const users: (Entry | Recurring)[] = [];
  for (const [k, v] of records) if (k.startsWith("e:") || k.startsWith("r:")) users.push(v as Entry | Recurring);

  for (const u of users) {
    for (const id of [u.accountId, u.toAccountId]) {
      if (!id) continue;
      const k = `a:${id}`;
      if (records.has(k)) continue;
      const v = lastKnown(k, all);
      if (v) revive(k, v, records, stamps, tombstones, touched);
    }
    if (u.kind !== "transfer" && u.category) {
      const k = `c:${u.kind}:${u.category}`;
      if (!records.has(k)) {
        const v: Category = (lastKnown(k, all) as Category | undefined) ?? { name: u.category, kind: u.kind, icon: "package", archived: false };
        revive(k, v, records, stamps, tombstones, touched);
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
      touched.add(k);
    }
  }
  return touched;
}

/** 两份 账本 + 元数据 是否相同（决定要不要写回）。 */
export function sameState(a: MergeResult, b: MergeResult): boolean {
  return canonical(recordsToObject(recordsOf(a.book))) === canonical(recordsToObject(recordsOf(b.book))) && canonical(a.meta) === canonical(b.meta);
}

function recordsToObject(m: Map<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(m);
}

// ---------- 与 CloudKit 交换的记录 ----------

/** CloudKit 里的一条记录（ext/cloudkit-native 的 CloudRecord）。 */
export interface WireRecord {
  key: string;
  stamp: number;
  deleted: boolean;
  /** 内容 JSON；删除时为空。 */
  payload: string;
}

/** 服务器上已确认的版本：键 → 时间戳，删除记为 -(时间戳 + 1)。 */
export type Synced = Record<string, number>;

const syncedValue = (stamp: number, deleted: boolean) => (deleted ? -(stamp + 1) : stamp);

/** 记下服务器上这条记录的版本。 */
export function markSynced(synced: Synced, r: { key: string; stamp: number; deleted: boolean }) {
  synced[r.key] = syncedValue(r.stamp, r.deleted);
}

/** 本机的这条记录（或墓碑）。不存在返回 null。 */
export function wireOf(book: Book, meta: SyncMeta, key: string, records = recordsOf(book)): WireRecord | null {
  if (records.has(key)) return { key, stamp: meta.stamps[key] ?? 0, deleted: false, payload: JSON.stringify(records.get(key)) };
  if (meta.tombstones[key] !== undefined) return { key, stamp: meta.tombstones[key], deleted: true, payload: "" };
  return null;
}

/** 本机与服务器已确认版本不同的记录：要上传的。 */
export function dirtyRecords(book: Book, meta: SyncMeta, synced: Synced, extra: Iterable<string> = []): WireRecord[] {
  const records = recordsOf(book);
  const keys = new Set<string>(extra);
  for (const k of records.keys()) if (synced[k] !== syncedValue(meta.stamps[k] ?? 0, false)) keys.add(k);
  for (const [k, t] of Object.entries(meta.tombstones)) if (synced[k] !== syncedValue(t, true)) keys.add(k);
  const out: WireRecord[] = [];
  for (const k of [...keys].sort()) {
    const w = wireOf(book, meta, k, records);
    if (w) out.push(w);
  }
  return out;
}

/** 收到的记录内容是否像样（别的设备、更新的版本写的，至少不能让界面崩）。 */
function validValue(key: string, v: any): boolean {
  if (key === "budget:total" || key.startsWith("budget:cat:")) return Number.isSafeInteger(v) && v >= 0;
  if (key.startsWith("order:")) return Array.isArray(v) && v.every((x) => typeof x === "string");
  if (!v || typeof v !== "object") return false;
  if (key.startsWith("e:")) return typeof v.id === "string" && ["expense", "income", "transfer"].includes(v.kind) && Number.isSafeInteger(v.cents) && typeof v.date === "string" && typeof v.accountId === "string" && Array.isArray(v.tags);
  if (key.startsWith("a:")) return typeof v.id === "string" && typeof v.name === "string" && Number.isSafeInteger(v.initialCents);
  if (key.startsWith("c:")) return typeof v.name === "string" && (v.kind === "expense" || v.kind === "income") && typeof v.icon === "string";
  if (key.startsWith("r:")) return typeof v.id === "string" && Number.isSafeInteger(v.cents) && typeof v.nextDate === "string" && typeof v.accountId === "string";
  return false;
}

export interface ApplyResult extends MergeResult {
  /** 本机账本变了。 */
  changed: boolean;
  /** 要（重新）上传的键：本机版本比服务器的新，或合并修复动过。 */
  push: string[];
}

/** 把服务器上来的记录（拉到的变化、冲突时服务器的版本）合并进本机。 */
export function applyRemote(local: { book: Book; meta: SyncMeta }, incoming: WireRecord[]): ApplyResult {
  const records = new Map<string, unknown>();
  const stamps: Record<string, number> = {};
  const tombstones: Record<string, number> = {};
  const given = new Map<string, WireRecord>();
  let clock = 0;
  for (const r of incoming) {
    if (!Number.isFinite(r.stamp)) continue;
    if (r.deleted) {
      tombstones[r.key] = r.stamp;
    } else {
      let v: unknown;
      try {
        v = JSON.parse(r.payload);
      } catch {
        continue;
      }
      if (!validValue(r.key, v)) continue;
      records.set(r.key, v);
      if (r.stamp) stamps[r.key] = r.stamp;
    }
    given.set(r.key, r);
    clock = Math.max(clock, r.stamp);
  }
  const localSide: Side = { records: recordsOf(local.book), meta: local.meta };
  const m = mergeSides([localSide, { records, meta: { stamps, tombstones, clock } }]);
  const result: MergeResult = { book: bookFromRecords(m.records), meta: { stamps: m.stamps, tombstones: m.tombstones, clock: m.clock } };

  const push = new Set<string>(m.repaired);
  for (const [k, r] of given) {
    const alive = m.records.has(k);
    const t = alive ? (m.stamps[k] ?? 0) : m.tombstones[k];
    if (t === undefined) continue;
    const sameAsServer = alive !== r.deleted && t === r.stamp && (!alive || same(m.records.get(k), records.get(k)));
    if (!sameAsServer) push.add(k);
  }
  return { ...result, changed: !sameState(result, local), push: [...push].sort() };
}
