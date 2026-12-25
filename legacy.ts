import { detectChannel, isDate, type Book, type CsvImport } from "./ledger";

export interface LegacySummary {
  expense: number;
  refund: number;
  income: number;
  duplicate: number;
  unpriced: number;
}

export type ImportPreview = CsvImport & { legacy?: LegacySummary };

// Compatible with the old Apple/Shared/Ledger.swift snapshot, not the v2 restore path.
export function legacyPreview(text: string, book: Book): ImportPreview {
  const snapshot = JSON.parse(text);
  if (snapshot?.producer !== "com.alex.MailLedger" || snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.entries))
    throw Error("请选择旧版账本.json");
  const seen = new Set(book.entries.flatMap(e => [e.source, e.id]));
  const legacy: LegacySummary = { expense: 0, refund: 0, income: 0, duplicate: 0, unpriced: 0 };
  const out: ImportPreview = { legacy, entries: [], newAccounts: [], newCategories: [], skipped: 0 };
  const accountId = "legacy-cmb";
  const existing = book.accounts.find(a => a.id === accountId);
  for (const row of snapshot.entries) {
    if (typeof row?.id !== "string" || !row.id || typeof row.posted !== "string" || !isDate(row.posted.slice(0, 10))
      || !["expense","income","refund"].includes(row.kind)) throw Error("旧账本记录格式错误");
    const id = "legacy:" + row.id;
    if (seen.has(id)) { legacy.duplicate++; out.skipped++; continue; }
    if (!Number.isSafeInteger(row.cents) || row.cents <= 0) { legacy.unpriced++; out.skipped++; continue; }
    if (row.kind === "expense") legacy.expense += row.cents;
    else if (row.kind === "refund") legacy.refund += row.cents;
    else legacy.income += row.cents;
    seen.add(id);
    const kind = row.kind === "expense" ? "expense" : "income";
    const category = row.kind === "refund" ? "退款" : String(row.category || "其他");
    if (![...book.categories, ...out.newCategories].some(c => c.kind === kind && c.name === category))
      out.newCategories.push({ kind, name: category, archived: false, icon: "📁" });
    out.entries.push({ id, source: id, date: row.posted.slice(0, 10), kind, category, accountId,
      cents: row.cents, note: [row.merchant, row.note].filter(Boolean).join(" · "),
      createdAt: Date.parse(row.posted) || 0,
      // 旧账本的时间戳就是交易时刻，按原文写的钟点记（不换算时区）。
      ...(/^\d{4}-\d\d-\d\d[T ]([01]\d|2[0-3]):[0-5]\d:[0-5]\d/.test(row.posted) ? { time: row.posted.slice(11, 19) } : {}),
      channel: detectChannel(String(row.merchant ?? ""), String(row.note ?? "")),
      tags: ["旧账本", ...(row.kind === "refund" ? ["退款"] : [])] });
  }
  if (out.entries.length && !existing) out.newAccounts.push({ id: accountId, name: "招行历史账本", type: "debit",
    initialCents: 0, archived: false, excludeFromTotal: true });
  return out;
}
