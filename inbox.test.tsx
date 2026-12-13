import { test, expect } from "nsh/test";
import { collectInbox } from "./inbox";
import { emptyBook } from "./ledger";
import type { Candidate } from "./mail";

const book=emptyBook();
const payment:Candidate={key:"legacy:sample",date:"2026-12-12",kind:"expense",accountId:"acc-cash",
  cents:1890,category:"餐饮",note:"测试咖啡馆",from:"",subject:"通知",rule:"后台邮件",issues:[]};

test("worker results: append once, queue ambiguous items, respect deletes and retries",()=>{
  const refund={...payment,key:"legacy:refund",kind:"income" as const,issues:["退款"]};
  const rows=[{seq:1,items:[payment]},{seq:2,items:[refund]}];
  const first=collectInbox(rows,0,[],[],[],book.accounts,book.categories,{},1);
  expect(first.ready.length).toBe(1);
  expect(first.ready[0].source).toBe(payment.key);
  expect(first.ready[0].id).toBe(payment.key);
  expect(first.review.length).toBe(1);
  expect(first.after).toBe(2);
  const replay=collectInbox(rows,0,first.ready,first.review,[],book.accounts,book.categories,{},2);
  expect(replay.ready.length+replay.review.length).toBe(0);
  const deleted=collectInbox(rows,0,[],[],[refund.key],book.accounts,book.categories,{"e:legacy:sample":2},3);
  expect(deleted.ready.length+deleted.review.length).toBe(0);
});

test("same-day same-amount messages never silently double book",()=>{
  const rows=[{seq:3,items:[payment,{...payment,key:"legacy:other"}]}];
  const batch=collectInbox(rows,2,[],[],[],book.accounts,book.categories,{},4);
  expect(batch.ready.length).toBe(0);
  expect(batch.review.length).toBe(2);
});
