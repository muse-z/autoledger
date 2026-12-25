declare const Bun: {stdin: {text(): Promise<string>}};
// Pure merge rules shared with the Mac UI. No file, network or database access here.
import {collectInbox} from "../inbox";
import {applySuggestion,decide, validProposal} from "../proposals";
import {stampChanges, type SyncMeta} from "../sync";
import type {Book} from "../ledger";

const input = JSON.parse(await Bun.stdin.text());
const {syncMeta,...rest}=input.snapshot;
let book:Book=rest;
let meta:SyncMeta=syncMeta;
if(book.version!==2 || !meta?.stamps || !meta.tombstones || !Number.isSafeInteger(meta.clock))
  throw Error("invalid local snapshot");
const {rows,after,pending,handled,requests,replies,ledger,now}=input;
const batch=collectInbox(rows,after,book.entries,pending,handled,book.accounts,book.categories,meta.tombstones,now);
function update(next:Book) {
  meta=stampChanges(book,next,meta,now);
  book=next;
}
if(batch.ready.length) update({...book,entries:[...book.entries,...batch.ready]});
let accepted=0, conflicts=0;
if(requests) {
  if(requests.format!=="ledger-labels-v1" || requests.ledger!==ledger || !Array.isArray(requests.queue)
    || !requests.queue.every(validProposal)) throw Error("invalid phone requests");
  for(const p of requests.queue) {
    if(replies[p.id]) continue;
    const result=decide(book,meta,p);
    if(result==="conflict"){ conflicts++; continue; }
    if(result!=="accepted") update({...book,entries:book.entries.map(e=>e.id===p.entryId?result:e)});
    replies[p.id]="accepted";
    accepted++;
  }
}
if(input.suggestion){
  const next=applySuggestion(book,meta,input.suggestion);
  if(next) update({...book,entries:book.entries.map(e=>e.id===next.id?next:e)});
}
console.log(JSON.stringify({book,meta,replies,accepted,conflicts,added:batch.ready.length,review:batch.review.length}));
