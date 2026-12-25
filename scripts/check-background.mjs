// bun scripts/check-background.mjs after building the Mac worker.
import {Database} from "bun:sqlite";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {emptyBook} from "../ledger.ts";
import {emptyMeta} from "../sync.ts";

const home=mkdtempSync(tmpdir()+"/ledger-sync-");
try{
  const support=home+"/Library/Application Support";
  const dir=support+"/com.muse-z.autoledger";
  const client=support+"/com.example.app";
  const drive=home+"/cloud";
  for(const d of [dir+"/worker",client,drive])mkdirSync(d,{recursive:true});
  execFileSync("bun",["build","service/merge.ts","--compile","--outfile="+dir+"/worker/merge"]);
  const run=()=>execFileSync(resolve("ext/mail-native/target/debug/autoledger-mail"),["--sync"],{env:{HOME:home,PATH:"/usr/bin:/bin"},stdio:"pipe"}).toString();
  const db=new Database(dir+"/ledger.sqlite3");
  for(const schema of ["book","inbox"])db.exec(readFileSync("ext/mail-native/src/"+schema+".sql","utf8").replace(/^\.timeout.*\n/,""));
  const item={key:"legacy:abc",date:"2026-01-01",category:"其他",cents:999,kind:"expense",accountId:"acc-cash",note:"Test",issues:[]};
  const manual={...item,key:"legacy:review",cents:500,issues:["check"]};
  db.run("INSERT INTO books(revision,body) VALUES(1,?)",JSON.stringify({...emptyBook(),syncMeta:emptyMeta()}));
  db.run("INSERT INTO mail_events(digest,payload) VALUES('a',?)",JSON.stringify([item,manual]));
  const settings=enabled=>writeFileSync(client+"/storage.json",JSON.stringify({"ledger.cloud.v2":JSON.stringify({enabled}),"ledger.drive.v1":JSON.stringify({ledger:"fixture",replies:{},revision:10})}));
  writeFileSync(dir+"/drive-folder",drive);
  const master=drive+"/AutoLedger-Mac.json";
  const read=()=>JSON.parse(readFileSync(master,"utf8"));
  settings(true);
  assert.match(run(),/added=1 review=1/);
  const first=read();
  assert.equal(first.book.entries.length,1);
  assert.equal(first.book.entries[0].id,item.key);
  assert.equal(first.book.entries[0].cents,999);
  run();
  assert.deepEqual(first,read());
  const p={entryId:item.key,base:first.meta.stamps["e:"+item.key],category:"其他",tags:[],note:"工作午餐",id:"phone"};
  mkdirSync(home+"/.local/bin",{recursive:true});
  writeFileSync(dir+"/worker/config.json",JSON.stringify({provider:"pi"}));
  writeFileSync(home+"/.local/bin/pi",`#!/bin/sh
grep -q '工作午餐' || exit 1
echo '{"transactions":[{"category":"餐饮"}]}'
`,{mode:0o700});
  writeFileSync(drive+"/AutoLedger-iPhone.json",JSON.stringify({format:"ledger-labels-v1",ledger:"fixture",queue:[p,{...p,id:"stale"}]}));
  settings(false);
  run();
  assert.deepEqual(first,read());
  settings(true);
  assert.match(run(),/accepted=1 conflicts=1/);
  const last=read();
  assert.equal(last.book.entries[0].category,"餐饮");
  assert.equal(last.book.entries[0].note,"工作午餐");
  assert.equal(last.book.entries[0].needsCategory,undefined);
  assert.equal(last.replies.phone,"accepted");
  assert.equal(last.replies.stale,undefined);
  assert.ok(last.revision>first.revision);
  run();
  assert.deepEqual(read(),last);
  writeFileSync(master,JSON.stringify({...last,revision:last.revision+100000}));
  assert.throws(run);
  assert.throws(run);
  assert.equal(read().revision,last.revision+100000);
  assert.equal(db.query("SELECT max(revision) r FROM books").get().r,4);
  db.close();
  console.log("Background sync passed: mail, review, replay, pause, phone edits, conflicts and newer snapshots");
}finally{rmSync(home,{recursive:true,force:true})}
