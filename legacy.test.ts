import { expect, test } from "nsh/test";
import { emptyBook } from "./ledger";
import { legacyPreview } from "./legacy";

test("legacy import counts refunds separately and only totals new rows", () => {
  const entries = [
    {id:"1",kind:"expense",cents:1890},
    {id:"2",kind:"refund",cents:500},
    {id:"3",kind:"income",cents:8500},
    {id:"4",kind:"income",cents:null},
  ].map(row => ({...row,posted:"2026-12-11T08:00:00+08:00"}));
  const text = JSON.stringify({producer:"com.alex.MailLedger",schemaVersion:1,entries});
  const book = emptyBook();
  const first = legacyPreview(text,book);
  expect(first.legacy).toEqual({expense:1890,refund:500,income:8500,duplicate:0,unpriced:1});
  book.entries = first.entries;
  const next = legacyPreview(text,book);
  expect(next.legacy).toEqual({expense:0,refund:0,income:0,duplicate:3,unpriced:1});
  expect(next.entries.length).toBe(0);
});
