// Read-only reconciliation. Only print counts, never ids, mail content or notes.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { emptyBook, decodeBook } from "../ledger.ts";
import { legacyPreview } from "../legacy.ts";

const [path, snapshot] = process.argv.slice(2);
if (!path) throw Error("请指定旧账本 SQLite 路径，可附加 iCloud 账本.json 路径");
const rows = JSON.parse(execFileSync("/usr/bin/sqlite3", ["-readonly", "-json", path, `
SELECT n.id, CASE n.kind WHEN 'payment' THEN 'expense' ELSE n.kind END AS kind,
  CASE n.kind WHEN 'payment' THEN p.paid_at ELSE n.posted END AS posted,
  CASE n.kind WHEN 'payment' THEN p.cents ELSE n.cents END AS cents,
  p.merchant,p.category,pn.note
FROM notices n
LEFT JOIN payments p ON p.id=n.id AND n.kind='payment'
LEFT JOIN payment_notes pn ON pn.payment_id=p.id
WHERE n.kind IN ('payment','refund','income')`],
  {encoding:"utf8", maxBuffer:32*1024*1024}) || "[]");
// Old income notices may have no stored amount. The original iCloud export
// recovers these fields from the mail body. Do not infer them from zeroes.
const pending = rows.filter(r=>r.kind==="expense" && r.cents==null);
console.log("Payment notices still missing a posted entry:",pending.length);
const postedRows = rows.filter(r=>r.kind!=="expense" || r.cents!=null);
const priced = postedRows.filter(r=>r.cents && r.posted);
const text = snapshot ? readFileSync(snapshot,"utf8") :
  JSON.stringify({producer:"com.alex.MailLedger",schemaVersion:1,entries:priced});
const source = JSON.parse(text).entries;
const byId = new Map(source.map(row=>[row.id,row]));
assert.equal(source.length,byId.size,"快照中有重复 ID");
const expected = snapshot ? postedRows : priced;
assert.equal(expected.length,source.length,"请先确认快照与旧库的同步日期");
for (const row of expected) {
  const exported = byId.get(row.id);
  assert.ok(exported && exported.kind===row.kind,"快照缺少记录或交易类型不一致");
  if (row.cents != null) assert.ok(row.cents===exported.cents,"金额不一致");
  if (row.posted) assert.ok(row.posted.slice(0,10)===exported.posted.slice(0,10),"交易日期不一致");
}
const book = emptyBook();
const result = legacyPreview(text,book);
book.entries = result.entries;
book.categories.push(...result.newCategories);
book.accounts.push(...result.newAccounts);
const restored = decodeBook(JSON.stringify(book),null);
assert.equal(restored.entries.length,source.length);
assert.equal(legacyPreview(text,restored).entries.length,0);
for (const e of restored.entries) {
  const row = byId.get(e.id.slice("legacy:".length));
  assert.ok(row && row.cents===e.cents && row.posted.slice(0,10)===e.date,"恢复后金额或日期不一致");
  assert.equal(e.tags.includes("退款") ? "refund" : e.kind,row.kind);
}
for (const kind of ["expense","refund","income"]) {
  console.log(kind,source.filter(r=>r.kind===kind).length,"rows checked");
}
console.log("Missing price or date in SQLite:",postedRows.length-priced.length, snapshot ? "(checked against snapshot)" : "(excluded)");
