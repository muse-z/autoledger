// 账本状态：一个 Book 信号 + 修改它的动作，每次修改都写入本机存储。

import process from "process";
import { Mail } from "mail-native";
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
  newId,
  type Recurring,
  runRecurring,
  STORAGE_KEY,
  todayString,
} from "./ledger";

export type Store = ReturnType<typeof createStore>;

export function createStore() {
  const book = signal<Book>(emptyBook());
  const loaded = signal(false);
  const error = signal("");

  // Serialize database writes. A slow older snapshot must never overwrite a newer one.
  const sqlite = process.platform === "macos" && !!process.dataDir;
  let tail = Promise.resolve();
  const save = (next: Book) => {
    const previous = book();
    book.set(next);
    const body = JSON.stringify(next);
    const write = sqlite ? tail.then(async () => { await Mail.book(body); }) : Storage.setItem(BOOK_KEY, body);
    tail = write.catch(() => { if (book() === next) book.set(previous); error.set("保存失败，请先导出备份并检查本机存储"); });
    return write;
  };
  const update = (fn: (b: Book) => Book) => save(fn(book()));

  /** 到期的周期账单记账。 */
  const catchUpRecurring = () => {
    const r = runRecurring(book().recurring, todayString(), newId, Date.now());
    if (r.entries.length || r.recurring.some((x, i) => x !== book().recurring[i])) {
      update((b) => ({ ...b, entries: [...b.entries, ...r.entries], recurring: r.recurring }));
    }
    return r.entries.length;
  };

  const ready = (async () => {
    const snapshot = sqlite ? await Mail.book("") : "";
    const rawBook = snapshot || await Storage.getItem(BOOK_KEY);
    const rawV1 = rawBook ? null : await Storage.getItem(STORAGE_KEY);
    const b = decodeBook(rawBook, rawV1);
    if (rawBook && JSON.parse(rawBook)?.entries?.length !== b.entries.length)
      throw Error("账本校验失败，已停止写入");
    book.set(b);
    if (!snapshot && ((sqlite && rawBook) || rawV1)) await save(b);
    catchUpRecurring();
    loaded.set(true);
  })();
  ready.catch(() => error.set("账本读取失败，已停止写入，请检查本地数据库"));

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
    const next: Category = { ...c, name, icon: c.icon.trim() || "📦" };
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
  const applyImport = (imp: CsvImport) =>
    update((b) => ({
      ...b,
      accounts: [...b.accounts, ...imp.newAccounts],
      categories: [...b.categories, ...imp.newCategories],
      entries: [...b.entries, ...imp.entries],
    }));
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
