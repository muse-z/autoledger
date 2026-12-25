import { mock } from "bun:test";
import assert from "node:assert/strict";
import { emptyBook } from "../ledger.ts";
import { matchRule, defaultSettings, MAIL_SETTINGS_KEY, MAIL_PENDING_KEY } from "../mail.ts";
import { review, ruleDraft, transactionPrompt, eligible } from "../ai.ts";
const book = emptyBook();
const s = defaultSettings();
const m = { uid:1, uidValidity:7, from:"bank@cmbchina.com", subject:"消费", date:"2026-01-01", text:"支付18.90元，余额900元，验证码123456" };
const tx = { kind:"expense", cents:1890, currency:"CNY", accountId:"acc-credit", date:m.date,
  category:"餐饮", merchant:"咖啡", evidence:"支付18.90元", ambiguities:[] };
const response = (...rows) => JSON.stringify({transactions:rows});
const rows = (...list) => review(response(...list),m,s,s.rules[0],book.accounts,book.categories,m.date);
const safe = c => eligible(c,book.accounts,book.categories);
assert(safe(rows(tx)[0]));
for (const kind of ["transfer","expense","income"]) {
  const [c] = review(response({...tx,kind}),{...m,text:"微信转账快捷支付18.90元"},s,s.rules[0],book.accounts,book.categories,m.date);
  assert.equal(safe(c),kind!=="income");
  assert.equal(c.category,"其他");
  if (safe(c)) assert.equal(c.kind,"expense");
}
assert(!safe(rows({...tx,kind:"transfer",evidence:"18.90元"})[0]));
for(const patch of [{category:"?"},{merchant:""},{ambiguities:["无法细分分类"]},{categoryUncertain:true}]){
  const c=rows({...tx,...patch})[0];
  assert(safe(c));
  assert.equal(c.category,"其他");
}
assert(!safe(rows({...tx,ambiguities:["分类和金额有疑问"]})[0]));
assert.equal(matchRule({...m,from:"cmbchina.com <bot@evil.test>"},s.rules),null);
assert.equal(matchRule({...m,from:"bot@cmbchina.com.evil.test"},s.rules),null);
assert.equal(matchRule({...m,from:"bot@msg.cmbchina.com"},s.rules)?.id,"bank");
for (const patch of [{evidence:"900元",cents:90000},{evidence:"余额900元",cents:90000},{accountId:"bad"},{date:"2026-02-30"},
    {cents:1900},{ambiguities:["请核对"]},{kind:"refund"},{currency:"USD"},{ambiguities:null}])
  assert(!safe(rows({...tx,...patch})[0]));
assert(!rows(tx,tx).some(safe));
assert(!safe(rows()[0]));
assert.throws(()=>ruleDraft('{"senders":[]}',"x"));
assert.equal(ruleDraft('{"name":"银行","senders":["cmbchina.com"],"keywords":["消费"]}',"id").id,"id");
assert(!transactionPrompt(m,book.accounts,book.categories).includes("123456"));

const db = new Map();
const storage = {getItem:async k=>db.get(k)??null,setItem:async(k,v)=>{ db.set(k,v); }};
const signal = v=>Object.assign(()=>v,{set:n=>{v=n}});
let calls = [];
let fail = true;
const Mail = {fetch: async ()=>[m,{...m,uid:2,text:"退款18.90元"}],analyze:async(cli,prompt)=>{
  calls.push(cli);
  assert(!prompt.includes("secret-password"));
  if (fail && cli==="pi") throw Error("offline");
  return response(prompt.includes("退款18.90元")?{...tx,kind:"refund",evidence:"退款18.90元"}:tx);
}};
mock.module("../ui.tsx",()=>({Button:null,Card:null,Chip:null,TextInput:null}));
mock.module("nsh",()=>({signal,computed:f=>f,Storage:storage,View:null,Text:null}));
mock.module("nsh/base",()=>({Button:null,Input:null}));
mock.module("mail-native",()=>({Mail}));
mock.module("react/jsx-dev-runtime",()=>({jsxDEV:()=>{}, Fragment:null}));
mock.module("nsh/jsx-dev-runtime",()=>({jsxDEV:()=>{}, Fragment:null}));
const { createMailController } = await import("../MailPage.tsx");
const timer = globalThis.setInterval;
globalThis.setInterval=()=>0;
db.set(MAIL_SETTINGS_KEY,JSON.stringify({...s,cli:"pi",autoConfirm:true,account:{...s.account,user:"user",password:"secret-password"}}));
const controller=createMailController({ready:Promise.resolve(),accounts:()=>book.accounts,categories:()=>book.categories,
  entries:()=>book.entries,addEntries:async list=>{book.entries.push(...list)}});
globalThis.setInterval=timer;
await Bun.sleep(1);
assert.equal(controller.settings().account.password,"secret-password");
Mail.test = async () => {throw Error("keychain unavailable")};
await controller.testConnection();
assert.equal(controller.settings().account.password,"secret-password");
assert.equal(JSON.parse(db.get(MAIL_SETTINGS_KEY)).account.password,"secret-password");
Mail.test = async options => {
  assert.equal(options.password, "secret-password");
  return true;
};
await controller.testConnection();
assert.equal(controller.settings().account.keychain,true);
assert.equal(JSON.parse(db.get(MAIL_SETTINGS_KEY)).account.password,"");
assert.equal(controller.settings().account.password,"");
await controller.fetchNow();
assert.equal(controller.settings().lastUid,0);
assert.equal(book.entries.length,0);
controller.updateSettings(s=>({...s,fallback:"claude"}));
await controller.fetchNow();
assert.deepEqual(calls,["pi","pi","claude","pi","claude"]);
assert.equal(book.entries.length,1);
assert.equal(controller.settings().lastUid,2);
assert.equal(JSON.parse(db.get(MAIL_PENDING_KEY)).length,1);
controller.acceptAll();
await Bun.sleep(1);
assert.equal(book.entries.length,1);
assert.equal(controller.pending().length,1);
await controller.fetchNow();
assert.equal(calls.length,5);
console.log("AI validation, provider fallback, cursor recovery, review and deduplication passed");

controller.updateAccount({host:"new.example"});
assert.equal(controller.settings().account.keychain,false);
controller.updateAccount({password:"temporary"});
assert.equal(JSON.parse(db.get(MAIL_SETTINGS_KEY)).account.password,"");
controller.updateAccount({port:995});
assert.equal(controller.settings().account.password,"");
console.log("Credential persistence and endpoint isolation passed");
