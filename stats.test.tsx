import {open,test,expect} from "nsh/test";
import {BOOK_KEY,emptyBook,monthlyTrend,todayString,shiftMonth,type Entry} from "./ledger";
import {insights} from "./insights";

function sample(m:string):Entry[] {
  const amounts=[10000,12000,5000,2500,4000,6000,8000,9000];
  return amounts.map((cents,i)=>({
    id:"s"+i,date:shiftMonth(m,Math.min(0,i-5))+"-01",
    kind:i===7?"income":"expense",cents,category:i===7?"工资":"餐饮",
    note:i===7?"工资入账":"餐厅 "+i,accountId:"acc-cash",tags:[],createdAt:i+1
  }));
}
test("insights compare matching days and exclude refunds and future months",()=>{
  const rows=sample("2026-03");
  rows.push({...rows[0],date:"2026-02-28"},{...rows[7],category:"退款",cents:50000});
  const d=insights(rows,monthlyTrend(rows,"2026-03",6),"expense",false,"2026-03-10");
  expect(d.change).toBe(250);
  expect(d.top[0].id).toBe("s6");
  expect(d.top.length).toBe(2);
  const income=insights(rows,monthlyTrend(rows,"2026-12",12),"income",true,"2026-03-10");
  expect(income.average).toBe(3000);
  expect(income.top.length).toBe(1);
  expect(income.change).toBe(null);
});
test("stats bars filter one month and ranking opens the order",async()=>{
  const m=todayString().slice(0,7);
  const app=await open("./App.tsx",{platform:"ios",storage:{[BOOK_KEY]:JSON.stringify({...emptyBook(),entries:sample(m)})}});
  await app.press("id:tab-stats");
  await app.scroll("id:phone-scroll",1500);
  await app.wait(650);
  await app.waitFor("id:top-s6");
  await app.wait(3000);
  await app.press("id:top-s6");
  await app.wait(500);
  await app.back();
  await app.wait(500);
  await app.scroll("id:phone-scroll",-1600);
  await app.wait(450);
  await app.press("id:stats-kind-income");
  await app.scroll("id:phone-scroll",1500);
  await app.wait(500);
  await app.waitFor("id:top-s7");
  await app.press("id:trend-"+m);
  await app.waitFor("id:entry-s7");
  expect(app.count("id:entry-s6")).toBe(0);
});
