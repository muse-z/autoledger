// bun scripts/check-drive.mjs — two stores, separate local queues and an in-memory folder.
import { mock } from "bun:test";
import assert from "node:assert/strict";
import { emptyBook } from "../ledger.ts";
import { emptyMeta, stampChanges } from "../sync.ts";

const files={}, local={};
let side, background="";
process.dataDir="fixture";
mock.module("mail-native",()=>({Mail:{background:()=>background}}));
mock.module("nsh",()=>({
  signal(value){return Object.assign(()=>value,{set(v){value=v}})},
  Storage:{getItem:k=>local[side+k],setItem:(k,v)=>{local[side+k]=v}}
}));
mock.module("cloudkit-native",()=>({CloudKit:{drive(action,body){
  if(action==="status")return "linked";
  if(action==="master")return files.macos;
  if(action==="read")return files[side==="ios"?"macos":"ios"];
  if(action==="write")files[side]=body;
}}}));
const {applySuggestion,requestCategory}=await import("../proposals.ts");
const {createDrive,decide}=await import("../drive.ts");
async function client(os,entries){
  Object.defineProperty(process,"platform",{value:side=os,configurable:true});
  let book={...emptyBook(),entries}, meta=emptyMeta();
  const change=entries=>{
    const next={...book,entries};
    meta=stampChanges(book,next,meta,Date.now());
    book=next;
  };
  const drive=createDrive({
    book:()=>emptyBook(),entries:()=>[],realBook:()=>book,realEntries:()=>book.entries,meta:()=>meta,flush(){},
    replaceRealEntry:e=>change(book.entries.map(x=>x.id===e.id?e:x)),
    applySynced(b,m){book=b;meta=m}
  });
  await drive.init();
  assert.equal(drive.phone,os==="ios");
  return {drive,change,entry:()=>book.entries[0],sync(){side=os;return drive.sync()}};
}
const e={id:"a",kind:"expense",date:"2026-01-01",accountId:"acc-debit",cents:1234,category:"其他",tags:["旧账本"],note:"test",createdAt:1};
const mac=await client("macos",[e]), phone=await client("ios",[]);
const round=async()=>{await mac.sync();await phone.sync()};
await round();
await phone.drive.submit(phone.entry(),"其他",[],"午餐");
await phone.sync();
await round();
const noted=phone.entry();
assert.equal(noted.note,"午餐");
assert.equal(noted.needsCategory,true);
const master=JSON.parse(files.macos);
const classification={id:e.id,stamp:master.meta.stamps["e:"+e.id],category:"餐饮"};
assert.equal(applySuggestion(master.book,master.meta,classification).category,"餐饮");
assert.equal(applySuggestion(master.book,master.meta,{...classification,stamp:0}),undefined);
assert.equal(applySuggestion(master.book,master.meta,{...classification,category:"退款"}),undefined);
assert(!requestCategory(e,{...e,note:"午餐",tags:["朋友"]}).needsCategory);
assert(!requestCategory(e,{...e,note:"午餐",category:"购物"}).needsCategory);
mac.change([e]);
await round();
await phone.drive.submit(phone.entry(),"餐饮",["早餐"]);
await phone.sync();
const request=JSON.parse(files.ios);
const p=request.queue[0];
for(const bad of [{category:"未知"},{tags:["退款"]},{entryId:"deleted"},{base:1}]){
  assert.equal(decide({...emptyBook(),entries:[e]},emptyMeta(),{...p,...bad}),"conflict");
}
p.cents=1;
files.ios=JSON.stringify(request);
await round();
assert.deepEqual(mac.entry(),{...e,category:"餐饮",tags:["旧账本","早餐"]});
assert.equal(phone.drive.pending().length,0);
await round();
assert.equal(mac.drive.conflicts().length,0);
await assert.rejects(phone.drive.submit(phone.entry(),"购物",[]));
for(const action of ["keep","apply","delete"]){
  mac.change([e]);
  await round();
  await phone.drive.submit(phone.entry(),"购物",[]);
  await phone.sync();
  mac.change(action==="delete"?[]:[{...e,cents:5432}]);
  await mac.sync();
  assert.equal(mac.drive.conflicts().length,1);
  const conflict=mac.drive.conflicts()[0];
  if(action==="delete")await assert.rejects(mac.drive.resolve(conflict,true));
  await mac.drive.resolve(conflict,action==="apply");
  await round();
  assert.equal(phone.drive.pending().length,0);
  if(action==="delete")assert.equal(phone.entry(),undefined);
  else {
    assert.equal(phone.entry().cents,5432);
    assert.equal(phone.entry().category,action==="apply"?"购物":"其他");
  }
}
const snapshot=JSON.parse(files.macos);
snapshot.revision+=5000;
snapshot.replies.worker="accepted";
files.macos=JSON.stringify(snapshot);
background=JSON.stringify({ledger:snapshot.ledger,revision:snapshot.revision,replies:snapshot.replies});
const reopened=await client("macos",snapshot.book.entries);
await reopened.sync();
const published=JSON.parse(files.macos);
assert.ok(published.revision>snapshot.revision);
assert.equal(published.replies.worker,"accepted");
const before=files.macos;
delete local["macosledger.drive.v1"];
const reset=await client("macos",[]);
await assert.rejects(reset.sync());
assert.equal(files.macos,before);
console.log("Drive round trips, replay, field restrictions, conflict choices and deletion passed");
