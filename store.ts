import process from "process";
import { Mail } from "mail-native";
// 账本状态：一个 Book 信号 + 修改它的动作，每次修改都写入本机存储。
// 每次保存还会比较前后两本账，给变了的记录打同步时间戳（sync.ts），iCloud 同步靠它合并。
// 演示模式：页面看到的 book 换成内存里的演示账本（demo.ts），页面上的修改只改演示账本；
// 真实账本照常读写、照常同步（realBook / addRealEntries 给 iCloud 同步和邮件导入用）。

import { computed, signal, Storage } from "nsh";
import {
  type Account,
  accountBalances,
  BOOK_KEY,
  type Book,
  type Budget,
  type Category,
  type CsvImport,
  decodeBook,
  DEFAULT_ACCOUNT_ID,
  emptyBook,
  type Entry,
  type Kind,
  type Recurring,
  runRecurring,
  STORAGE_KEY,
  todayString,
} from "./ledger";
import { demoBook } from "./demo";
import { emptyMeta, type SyncMeta, stampChanges } from "./sync";

export const SYNC_META_KEY = "ledger.sync.v1";
/** 演示模式开关（只存开关，不存演示数据）。 */
export const DEMO_KEY = "ledger.demo.v1";

export type Store = ReturnType<typeof createStore>;

export function createStore(options: { manualCatchUp?: boolean } = {}) {
  /** 真实账本。 */
  const real = signal<Book>(emptyBook());
  /** 演示账本；null 表示没开演示模式。 */
  const demoData = signal<Book | null>(null);
  const demo = computed(() => demoData() !== null);
  /** 页面看到的账本。 */
  const book = computed(() => demoData() ?? real());
  const meta = signal<SyncMeta>(emptyMeta());
  /** 本机修改的次数（同步写入的不算），iCloud 同步据此判断是否需要上传。 */
  const localRevision = signal(0);
  const loaded = signal(false);
  const error = signal("");

  const sqlite = process.platform === "macos" && !!process.dataDir;
  let tail = Promise.resolve();
  let initialized = false;
  let committed = { book: real(), meta: meta() };
  const persist = (next: Book, nextMeta: SyncMeta) => {
    if (!initialized) throw Error("账本尚未成功读取");
    real.set(next);
    meta.set(nextMeta);
    const write = tail.then(async () => {
      if (sqlite) {
        // 同一 SQLite 快照包含账本、版本戳和删除标记。旧快照没有 syncMeta。
        await Mail.book(JSON.stringify({ ...next, syncMeta: nextMeta }));
      } else {
        await Storage.setItem(BOOK_KEY, JSON.stringify(next));
        await Storage.setItem(SYNC_META_KEY, JSON.stringify(nextMeta));
      }
      committed = { book: next, meta: nextMeta };
      error.set("");
    });
    tail = write.catch(() => {
      if (real() === next) {
        real.set(committed.book);
        meta.set(committed.meta);
      }
      error.set("保存失败，请检查本机存储");
    });
    return write;
  };
  const flush = async () => {
    await tail;
    if (error()) throw Error(error());
  };
  const save = (next: Book) => {
    const shown = demoData();
    if (shown) {
      demoData.set(next);
      return Promise.resolve();
    }
    return saveReal(next);
  };
  const saveReal = (next: Book) => {
    const nextMeta = stampChanges(real(), next, meta(), Date.now());
    const write = persist(next, nextMeta);
    localRevision.update((n) => n + 1);
    return write;
  };
  /** 写入同步合并的结果：不打时间戳，也不算本机修改。 */
  const applySynced = (next: Book, nextMeta: SyncMeta) => persist(next, nextMeta);
  const update = (fn: (b: Book) => Book) => save(fn(book()));

  /** 到期的周期账单记账。 */
  const catchUp = (b: Book, write: (next: Book) => unknown) => {
    const r = runRecurring(b.recurring, todayString(), Date.now());
    if (r.entries.length || r.recurring.some((x, i) => x !== b.recurring[i])) {
      write({ ...b, entries: [...b.entries, ...r.entries], recurring: r.recurring });
    }
    return r.entries.length;
  };
  /** 真实账本总是补记；演示模式下演示账本也补。返回页面上那本账补了几笔。 */
  const catchUpRecurring = () => {
    const n = catchUp(real(), saveReal);
    const shown = demoData();
    return shown ? catchUp(shown, (next) => demoData.set(next)) : n;
  };

  const ready = (async () => {
    const snapshot = sqlite ? await Mail.book("") : "";
    const rawBook = snapshot || await Storage.getItem(BOOK_KEY);
    const rawV1 = rawBook ? null : await Storage.getItem(STORAGE_KEY);
    const b = decodeBook(rawBook, rawV1);
    const parsed = rawBook ? JSON.parse(rawBook) : null;
    if (rawBook && (parsed?.version !== 2 || parsed.entries?.length !== b.entries.length))
      throw Error("账本校验失败");
    const rawMeta = snapshot ? JSON.stringify(parsed.syncMeta ?? null) : await Storage.getItem(SYNC_META_KEY);
    meta.set(decodeMeta(rawMeta));
    real.set(b);
    committed = {book:b, meta:meta()};
    initialized = true;
    if (!snapshot && ((sqlite && rawBook) || rawV1)) await persist(b, meta());
    if (!options.manualCatchUp) catchUpRecurring();
    loaded.set(true);
  })();
  ready.catch(() => { initialized = false; error.set("账本读取失败，已停止写入"); });

  /** 打开或关闭演示数据。打开时按今天重新生成；关闭后演示数据和在演示里做的修改一起丢掉。 */
  const setDemo = (on: boolean) => {
    demoData.set(on ? demoBook(todayString()) : null);
    Storage.setItem(DEMO_KEY, on ? "1" : "").catch(() => {});
  };
  Storage.getItem(DEMO_KEY).then((v) => { if (v === "1" && !demoData()) demoData.set(demoBook(todayString())); }).catch(() => {});

  /** 真实账目和账户，邮件导入用：演示模式下拉到的邮件也记进真实账本。 */
  const realEntries = computed(() => real().entries);
  const realAccounts = computed(() => real().accounts);
  const realCategories = computed(() => real().categories);
  const addRealEntries = (list: Entry[]) => saveReal({ ...real(), entries: [...real().entries, ...list] });

  const entries = computed(() => book().entries);
  const accounts = computed(() => book().accounts);
  const activeAccounts = computed(() => book().accounts.filter((a) => !a.archived));
  const categories = computed(() => book().categories);
  const balances = computed(() => accountBalances(book().accounts, book().entries));

  const activeCategories = (kind: Kind) => book().categories.filter((c) => c.kind === kind && !c.archived);
  const accountName = (id: string | undefined) => book().accounts.find((a) => a.id === id)?.name ?? "未知账户";

  // ---------- 账目 ----------
  const upsertEntry = (e: Entry) =>
    update((b) => ({ ...b, entries: b.entries.some((x) => x.id === e.id) ? b.entries.map((x) => (x.id === e.id ? e : x)) : [...b.entries, e] }));
  const addEntries = (list: Entry[]) => update((b) => ({ ...b, entries: [...b.entries, ...list] }));
  const deleteEntry = (id: string) => update((b) => ({ ...b, entries: b.entries.filter((x) => x.id !== id) }));

  // ---------- 账户 ----------
  const upsertAccount = (a: Account) =>
    update((b) => ({ ...b, accounts: b.accounts.some((x) => x.id === a.id) ? b.accounts.map((x) => (x.id === a.id ? a : x)) : [...b.accounts, a] }));
  const accountUsed = (id: string) =>
    book().entries.some((e) => e.accountId === id || e.toAccountId === id) || book().recurring.some((r) => r.accountId === id || r.toAccountId === id);
  /** 有记录的账户只能归档；默认账户不能删。 */
  const deleteAccount = (id: string): boolean => {
    if (id === DEFAULT_ACCOUNT_ID || accountUsed(id)) return false;
    update((b) => ({ ...b, accounts: b.accounts.filter((a) => a.id !== id) }));
    return true;
  };

  // ---------- 分类 ----------
  const categoryUsed = (kind: Kind, name: string) =>
    book().entries.some((e) => e.kind === kind && e.category === name) || book().recurring.some((r) => r.kind === kind && r.category === name);
  /** 新增或修改分类；改名时一并改掉账目、预算、周期账单里的分类名。返回错误文字或 null。 */
  const saveCategory = (oldName: string | null, c: Category): string | null => {
    const name = c.name.trim();
    if (!name) return "分类名不能为空";
    const clash = book().categories.some((x) => x.kind === c.kind && x.name === name && x.name !== oldName);
    if (clash) return "已有同名分类";
    const next: Category = { ...c, name, icon: c.icon.trim() || "package" };
    update((b) => {
      const rename = (n: string, kind: string) => (oldName !== null && kind === c.kind && n === oldName ? name : n);
      const budgetCats = { ...b.budget.categories };
      if (c.kind === "expense" && oldName !== null && oldName !== name && budgetCats[oldName] !== undefined) {
        budgetCats[name] = budgetCats[oldName];
        delete budgetCats[oldName];
      }
      return {
        ...b,
        categories:
          oldName === null ? [...b.categories, next] : b.categories.map((x) => (x.kind === c.kind && x.name === oldName ? next : x)),
        entries: oldName === null || oldName === name ? b.entries : b.entries.map((e) => ({ ...e, category: rename(e.category, e.kind) })),
        recurring: oldName === null || oldName === name ? b.recurring : b.recurring.map((r) => ({ ...r, category: rename(r.category, r.kind) })),
        budget: { ...b.budget, categories: budgetCats },
      };
    });
    return null;
  };
  const deleteCategory = (kind: Kind, name: string): boolean => {
    if (categoryUsed(kind, name)) return false;
    update((b) => {
      const budgetCats = { ...b.budget.categories };
      if (kind === "expense") delete budgetCats[name];
      return { ...b, categories: b.categories.filter((c) => !(c.kind === kind && c.name === name)), budget: { ...b.budget, categories: budgetCats } };
    });
    return true;
  };
  const moveCategory = (kind: Kind, name: string, delta: -1 | 1) =>
    update((b) => {
      const list = [...b.categories];
      const same = list.map((c, i) => [c, i] as const).filter(([c]) => c.kind === kind);
      const pos = same.findIndex(([c]) => c.name === name);
      const other = same[pos + delta];
      if (pos < 0 || !other) return b;
      const i = same[pos][1];
      const j = other[1];
      [list[i], list[j]] = [list[j], list[i]];
      return { ...b, categories: list };
    });

  // ---------- 预算 ----------
  const setBudget = (budget: Budget) => update((b) => ({ ...b, budget }));

  // ---------- 周期账单 ----------
  const upsertRecurring = (r: Recurring) => {
    update((b) => ({ ...b, recurring: b.recurring.some((x) => x.id === r.id) ? b.recurring.map((x) => (x.id === r.id ? r : x)) : [...b.recurring, r] }));
    return catchUpRecurring();
  };
  const deleteRecurring = (id: string) => update((b) => ({ ...b, recurring: b.recurring.filter((r) => r.id !== id) }));

  // ---------- 导入 / 备份 ----------
  const imported = (b: Book, imp: CsvImport): Book => ({
      ...b,
      accounts: [...b.accounts, ...imp.newAccounts],
      categories: [...b.categories, ...imp.newCategories],
      entries: [...b.entries, ...imp.entries],
    });
  const applyImport = (imp: CsvImport) => update(b => imported(b, imp));
  const importReal = (imp: CsvImport) => saveReal(imported(real(), imp));
  const replaceRealEntry = (entry: Entry) => saveReal({ ...real(), entries: real().entries.map(e => e.id === entry.id ? entry : e) });
  const backupJson = () => JSON.stringify(book(), null, 2);
  /** 从备份恢复；返回错误文字或 null。 */
  const restoreJson = (text: string): string | null => {
    try {
      const parsed = JSON.parse(text);
      if (!parsed || parsed.version !== 2 || !Array.isArray(parsed.entries)) return "这不是记账本的备份文件";
      save(decodeBook(text, null));
      return null;
    } catch {
      return "备份文件无法解析";
    }
  };

  return {
    book,
    /** 真实账本，iCloud 同步只读这个。 */
    realBook: real,
    realEntries,
    realAccounts,
    realCategories,
    addRealEntries,
    replaceRealEntry,
    importReal,
    demo,
    setDemo,
    meta,
    localRevision,
    applySynced,
    flush,
    loaded,
    error,
    ready,
    entries,
    accounts,
    activeAccounts,
    categories,
    balances,
    activeCategories,
    accountName,
    upsertEntry,
    addEntries,
    deleteEntry,
    upsertAccount,
    accountUsed,
    deleteAccount,
    categoryUsed,
    saveCategory,
    deleteCategory,
    moveCategory,
    setBudget,
    upsertRecurring,
    deleteRecurring,
    catchUpRecurring,
    applyImport,
    backupJson,
    restoreJson,
  };
}

function decodeMeta(raw: string | null): SyncMeta {
  if (!raw) return emptyMeta();
  try {
    const m = JSON.parse(raw);
    const nums = (v: unknown) =>
      Object.fromEntries(Object.entries(v && typeof v === "object" ? v : {}).filter(([, n]) => typeof n === "number" && Number.isFinite(n))) as Record<string, number>;
    return { stamps: nums(m.stamps), tombstones: nums(m.tombstones), clock: Number.isFinite(m.clock) ? m.clock : 0 };
  } catch {
    return emptyMeta();
  }
}
