import { signal, Text, View } from "nsh";
import { Pressable as Button, Segmented } from "../ui";
import type { AppCtx } from "../context";
import { EMPTY_FILTER, todayString, type Entry } from "../ledger";
import { money, overview, type Period } from "../overview";
import { colors, Ring, Trend } from "./PhoneCharts";

const ink="text-foreground";
const muted="text-muted-foreground";
const heading="text-lg font-semibold text-foreground";
const panel="rounded-(--radius) border border-border bg-card p-4 gap-3";
type Scope={name:string; start:string; end:string; category?:string};

function Heat(p:{entries:Entry[];year:string;select:(value:string)=>void;open:(scope:Scope)=>void}) {
  const years=[...new Set([todayString().slice(0,4),...p.entries.map(e=>e.date.slice(0,4))])].sort();
  const totals=Array<number>(12).fill(0);
  for(const e of p.entries)if(e.kind==="expense"&&e.date.startsWith(p.year)) totals[+e.date.slice(5,7)-1]+=e.cents;
  const peak=Math.max(1,...totals);
  const shades=["bg-muted","bg-primary/10","bg-primary/20","bg-primary/30","bg-primary/40","bg-primary/50"];
  const move=(delta:number)=>p.select(years[(years.indexOf(p.year)+delta+years.length)%years.length]);
  return <View class={panel}>
    <View class="flex-row items-center justify-between">
      <Text class={heading}>月度支出热力图</Text>
      <View class="flex-row items-center gap-2">
        {years.length>1?<Button onPress={()=>move(-1)} class="px-2"><Text class={ink+" text-xl"}>‹</Text></Button>:null}
        <Text class={ink+" text-base"}>{p.year}</Text>
        {years.length>1?<Button onPress={()=>move(1)} class="px-2"><Text class={ink+" text-xl"}>›</Text></Button>:null}
      </View>
    </View>
    <View class="gap-2">{[0,3,6,9].map(offset=><View class="flex-row gap-2">
      {[offset,offset+1,offset+2].map(i=>{
        const key=p.year+"-"+String(i+1).padStart(2,"0");
        return <Button testID={"heat-"+key} class={"flex-1 rounded-[9px] p-2 gap-1 active:opacity-60 "+shades[Math.round(totals[i]*5/peak)]}
          onPress={()=>p.open({name:p.year+" 年 "+(i+1)+" 月消费",start:key+"-01",end:key+"-31"})}>
          <Text class={ink+" font-semibold text-[13px]"}>{i+1} 月</Text>
          <Text style={{numberOfLines:1}} adjustsFontSizeToFit minimumFontScale={0.68} class={ink+" text-[12px]"}>{totals[i]?money(totals[i]):"—"}</Text>
        </Button>
      })}
    </View>)}</View>
  </View>;
}

function Summary(p:{entries:Entry[];period:Period;open:(scope:Scope)=>void}) {
  const s=overview(p.entries,p.period,todayString());
  const value=money(s.balance);
  return <>
    <View class="bg-primary rounded-[21px] px-5 py-[21px] gap-2">
      <Text class="text-primary-foreground text-base">{p.period}结余</Text>
      <Text style={{numberOfLines:1}} adjustsFontSizeToFit minimumFontScale={0.68} class={`text-primary-foreground font-semibold ${value.length>14?"text-[30px]":value.length>12?"text-[34px]":"text-[40px]"}`}>{value}</Text>
      <View class="h-px my-2 bg-primary-foreground/30"/>
      <View class="flex-row gap-1">
        {[["收入",money(s.income)],["净支出",money(s.net)],["有流水天数",s.active+" 天"]].map(([label,v])=>
          <View class="flex-1 gap-1"><Text class="text-primary-foreground text-[13px]">{label}</Text>
            <Text style={{numberOfLines:1}} adjustsFontSizeToFit minimumFontScale={0.68} class={`text-primary-foreground font-semibold ${v.length>10?"text-[14px]":"text-[16px]"}`}>{v}</Text></View>)}
      </View>
    </View>
    <View class="flex-row gap-2">
      {[["储蓄率",s.savings],["日均支出",money(s.daily)],["日均笔数",s.frequency]].map(([label,v])=>
        <View class="flex-1 gap-1.5 bg-card border border-border rounded-[13px] p-3">
          <Text class={muted+" text-[13px]"}>{label}</Text>
          <Text style={{numberOfLines:1}} adjustsFontSizeToFit minimumFontScale={0.68} class={ink+" font-semibold "+(v.length>9?"text-[15px]":"text-[19px]")}>{v}</Text>
        </View>)}
    </View>
    <View class={panel}><Text class={heading}>结余走势</Text><Trend summary={s}/></View>
    <View class={panel}>
      <View class="flex-row items-center justify-between"><Text class={heading}>支出分类</Text>
        <Text class="text-foreground text-base font-medium">{money(s.expense)}</Text></View>
      {s.categories.length ? <View class="flex-row items-center gap-3">
        <Ring summary={s}/>
        <View class="flex-1">{s.categories.map((c,i)=>
          <Button testID={"category-"+c.category} class="flex-row items-center gap-1.5 py-1.5 active:opacity-60"
            onPress={()=>p.open({name:c.category,start:s.start,end:s.today,category:c.category})}>
            <View class="size-2 rounded-full" style={{backgroundColor:colors()[i%colors().length]}}/>
            <Text style={{numberOfLines:1}} adjustsFontSizeToFit minimumFontScale={0.68} class={ink+" flex-1 text-[14px]"}>{c.category}</Text>
            <Text class={ink+" text-[15px]"}>{money(c.cents)}</Text>
            <Text class="text-muted-foreground text-lg">›</Text>
          </Button>)}</View>
      </View>:<Text class={muted}>这段时间暂无消费</Text>}
      <View class="flex-row justify-between"><Text class={muted+" text-xs"}>到账退款</Text>
        <Text class={muted+" text-xs"}>{money(s.refund)}</Text></View>
    </View>
  </>;
}


export function OverviewPage(props:{app:AppCtx}) {
  const app = props.app;
  const period = signal<Period>("本月");
  const year = signal(todayString().slice(0,4));
  const open = (range:Scope) => {
    app.filter.set({...EMPTY_FILTER, kind:"expense", category:range.category ?? "all", range});
    app.open("home");
  };
  return <View class="gap-4">
    <Segmented testIDPrefix="segment" options={(["本月","今年","累计"] as Period[]).map(value=>({value,label:value}))}
      value={period()} onChange={(value:Period)=>period.set(value)} class={app.desktop?"w-72":""}/>
    <View class={app.desktop?"flex-row gap-5":"gap-4"}>
      <View class={app.desktop?"flex-1 gap-4":"gap-4"}>
        {() => {
          const entries = app.store.entries(), selected = period();
          return <Summary entries={entries} period={selected} open={open}/>;
        }}
      </View>
      <View class={app.desktop?"flex-1 gap-4":"gap-4"}>
        {() => {
          const entries = app.store.entries(), selected = year();
          return <Heat entries={entries} year={selected} select={v=>year.set(v)} open={open}/>;
        }}
      </View>
    </View>
  </View>;
}
