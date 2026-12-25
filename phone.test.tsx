import {open,test,expect} from "nsh/test";
import {BOOK_KEY,emptyBook,summarize,monthlyTrend,todayString,type Entry} from "./ledger";
import {overview} from "./overview";
const today=todayString();
const rows:Entry[]=[["工资",31504000],["餐饮",-58000],["购物",-92000],["交通",-130000],["其他",-348600],["退款",24000]].map(([cat,n],i)=>({
 id:"demo"+i,date:today.slice(0,8)+String(Math.min(i*2+1,Number(today.slice(8)))).padStart(2,"0"),
 kind:Number(n)<0?"expense":"income",cents:Math.abs(Number(n)),category:String(cat),note:["工资","咖啡店","书店","地铁","日常消费","商品退款"][i],accountId:"acc-debit",tags:[],createdAt:100+i
}));
test("overview separates refunds and expenses",()=>{
 const s=overview(rows,"本月",today);
 expect(s.refund).toBe(24000);
 const summary = summarize(rows);
 expect(summary.refund).toBe(s.refund);
 expect(summary.balance).toBe(s.balance);
 expect(monthlyTrend(rows,today.slice(0,7),1)[0].income).toBe(s.income);
 expect(s.net).toBe(604600);
 expect(s.balance).toBe(30899400);
});
test("browse categories and search the ledger on each platform",async()=>{
 const app=await open("./App.tsx",{platform:"ios",storage:{[BOOK_KEY]:JSON.stringify({...emptyBook(),entries:rows})}});
 await app.press("id:tab-overview");
 expect(app.texts()).toContain("¥308,994.00");
 await app.press("id:segment-今年");
 expect(app.texts()).toContain("今年结余");
 await app.scroll("id:phone-scroll",800);
 await app.wait(350);
 await app.press("id:heat-"+today.slice(0,7));
 await app.waitFor("id:entry-demo1");
 await app.press("id:tab-overview");
 await app.scroll("id:phone-scroll",460);
 await app.wait(350);
 await app.press("id:category-餐饮");
 await app.waitFor("id:entry-demo1");
 expect(app.count("id:entry-demo3")).toBe(0);
 await app.press("id:clear-filter");
 await app.press("id:toggle-filter");
 await app.press("id:filter-kind-refund");
 await app.waitFor("id:entry-demo5");
 expect(app.count("id:entry-demo1")).toBe(0);
 await app.press("id:clear-filter");
 await app.type("id:search","咖啡");
 await app.waitFor("id:entry-demo1");
 expect(app.count("id:entry-demo3")).toBe(0);
 await app.wait(350);
 await app.press("id:tab-me");
 if(app.count("id:go-other")){
   expect(app.count("id:go-data")).toBe(0);
   await app.press("id:go-sync");
   await app.waitFor("id:choose-folder");
   await app.press("id:cloud-toggle");
   await app.waitFor("id:cloud-sync-now");
   await app.press("id:cloud-toggle");
   await app.back();
   await app.press("id:go-other");
   await app.waitFor("id:entry-demo4");
   expect(app.count("id:entry-demo1")).toBe(0);
   await app.press("id:entry-demo4");
   await app.waitFor("id:label-餐饮");
   await app.waitFor("id:label-note");
   await app.type("id:label-note","工作午餐");
   await app.waitFor("提交并自动分类");
   await app.wait(400);
   await app.press("id:label-餐饮");
   await app.waitFor("提交给 Mac");
   expect(app.count("id:submit-label")).toBe(1);
   return;
 }
 await app.waitFor("id:go-data");
 await app.press("id:go-data");
 await app.waitFor("id:export-csv");
});
