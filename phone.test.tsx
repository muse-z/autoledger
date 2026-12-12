import {open,test,expect} from "nsh/test";
import {BOOK_KEY,emptyBook,todayString,type Entry} from "./ledger";
import {overview} from "./overview";
const today=todayString();
const rows:Entry[]=[["工资",31504000],["餐饮",-58000],["购物",-92000],["交通",-130000],["其他",-348600],["退款",24000]].map(([cat,n],i)=>({
 id:"demo"+i,date:today.slice(0,8)+String(Math.min(i*2+1,Number(today.slice(8)))).padStart(2,"0"),
 kind:Number(n)<0?"expense":"income",cents:Math.abs(Number(n)),category:String(cat),note:["工资","咖啡店","书店","地铁","日常消费","商品退款"][i],accountId:"acc-debit",tags:[],createdAt:100+i
}));
test("overview separates refunds and expenses",()=>{
 const s=overview(rows,"本月",today);
 expect(s.refund).toBe(24000);
 expect(s.net).toBe(604600);
 expect(s.balance).toBe(30899400);
});
test("browse categories and search the ledger on each platform",async()=>{
 const app=await open("./App.tsx",{platform:"ios",storage:{[BOOK_KEY]:JSON.stringify({...emptyBook(),entries:rows})}});
 // The native process is macOS in headless runs even with an iOS-sized host.
 if (app.texts().includes("筛选")) {
   await app.type("id:search","咖啡");
   expect(app.texts().some(t=>t.includes("咖啡店"))).toBe(true);
   expect(app.texts().some(t=>t.includes("地铁"))).toBe(false);
   return;
 }
 expect(app.texts()).toContain("我的账本");
 await app.press("id:segment-今年");
 await app.scroll("id:phone-scroll",750);
 await app.wait(400);

 await app.press("id:heat-"+today.slice(0,7));
 await app.waitFor("id:entry-demo1");
 await app.press("id:tab-home");
 await app.scroll("id:phone-scroll",750);
 await app.wait(400);
 await app.press("id:category-餐饮");
 await app.waitFor("id:entry-demo1");
 await app.press("id:tab-flow");
 await app.press("id:segment-退款");
 await app.waitFor("id:entry-demo5");
 expect(app.texts()).not.toContain("咖啡店");
 await app.press("id:segment-全部");
 await app.type("id:search","咖啡");
 await app.waitFor("id:entry-demo1");
 expect(app.texts()).not.toContain("地铁");
 await app.wait(350);
 await app.press("id:tab-sync");
 await app.waitFor("id:go-data");
 await app.press("id:go-data");
 await app.waitFor("id:export-csv");
});
