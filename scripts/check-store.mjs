// Exercise the Mac snapshot boundary without opening the user's database.
import assert from "node:assert/strict";
import { mock } from "bun:test";
import { BOOK_KEY, emptyBook } from "../ledger.ts";

const signal = value => Object.assign(() => value, {
  set: next => { value = next; },
  update: fn => { value = fn(value); },
});
const original = emptyBook();
const entry = {id:"test", accountId:"acc-cash", category:"餐饮", tags:[], kind:"expense",
  cents:1200, note:"test", date:"2026-01-02", createdAt:1};
original.entries.push(entry);
const local = new Map([[BOOK_KEY,JSON.stringify(original)]]);
let snapshot = "";
let fail = false;
Object.defineProperty(process,"platform",{value:"macos"});
process.dataDir = "fixture";
mock.module("nsh", () => ({signal,computed:fn=>fn,Storage:{getItem:async k=>local.get(k)??null}}));
mock.module("mail-native", () => ({Mail:{book:async body=>{
  if (!body) return snapshot;
  if (fail) throw Error("disk full");
  snapshot = body;
  return "";
}}}));
const {createStore} = await import("../store.ts");
const store = createStore();
await store.ready;
assert.equal(JSON.parse(snapshot).entries.length,1);
await Promise.all([store.upsertEntry({...entry,cents:100}),store.deleteEntry("test")]);
await store.flush();
const saved = JSON.parse(snapshot);
assert.equal(saved.entries.length,0);
assert(saved.syncMeta.tombstones["e:test"]>0);
const reopened = createStore();
await reopened.ready;
assert.deepEqual(reopened.meta(),saved.syncMeta);
fail = true;
await assert.rejects(reopened.upsertEntry(entry));
await assert.rejects(reopened.flush());
assert.equal(reopened.entries().length,0);
assert.deepEqual(reopened.meta(),saved.syncMeta);
console.log("Mac migration, write ordering, deletion metadata, restart and rollback passed");
