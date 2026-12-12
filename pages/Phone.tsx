import { computed, Keyboard, Scroll, signal, Text, View, type JSX } from "nsh";
import { Button, Input, NavPage } from "nsh/base";
import type { AppCtx } from "../context";
import { todayString, type Entry } from "../ledger";
import { kindLabel, money, overview, type Period } from "../overview";
import { colors, Glyph, Ring, Trend } from "./PhoneCharts";

const ink="text-[#203e30]";
const muted="text-[#797b78]";
const heading="text-[18px] font-semibold text-[#171917]";
const panel="rounded-[19px] border border-[#e5e5df] bg-[#fdfdfc] p-4 gap-3";
const tabs=["概览","流水","同步"];
type Scope={name:string; start:string; end:string; category?:string};

function Segments(p:{labels:string[];selected:string;pick:(label:string)=>void}) {
  return <View class="flex-row rounded-full bg-[#e3e3e1] p-[3px]">
    {p.labels.map(label=><Button testID={"segment-"+label} onPress={()=>p.pick(label)}
      class={`flex-1 rounded-full h-[29px] items-center justify-center ${p.selected===label?"bg-white shadow-sm":""}`}>
      <Text class="text-[13px] font-medium text-[#1a1b19]">{label}</Text>
    </Button>)}
  </View>;
}

function Heat(p:{entries:Entry[];year:string;select:(value:string)=>void;open:(scope:Scope)=>void}) {
  const years=[...new Set([todayString().slice(0,4),...p.entries.map(e=>e.date.slice(0,4))])].sort();
  const totals=Array<number>(12).fill(0);
  for(const e of p.entries)if(e.kind==="expense"&&e.date.startsWith(p.year)) totals[+e.date.slice(5,7)-1]+=e.cents;
  const peak=Math.max(1,...totals);
  const shades=["bg-[#eff2ef]","bg-[#e0e8e2]","bg-[#d2ded5]","bg-[#c4d3c7]","bg-[#b3c6b7]","bg-[#a2b7a7]"];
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
    <View class="bg-[#1e3d2e] rounded-[21px] px-5 py-[21px] gap-2">
      <Text class="text-[#e8efe8] text-base">{p.period}结余</Text>
      <Text style={{numberOfLines:1}} adjustsFontSizeToFit minimumFontScale={0.68} class={`text-white font-semibold ${value.length>14?"text-[30px]":value.length>12?"text-[34px]":"text-[40px]"}`}>{value}</Text>
      <View class="h-px my-2 bg-[#496355]"/>
      <View class="flex-row gap-1">
        {[["收入",money(s.income)],["净支出",money(s.net)],["有流水天数",s.active+" 天"]].map(([label,v])=>
          <View class="flex-1 gap-1"><Text class="text-[#c5d2c8] text-[13px]">{label}</Text>
            <Text style={{numberOfLines:1}} adjustsFontSizeToFit minimumFontScale={0.68} class={`text-white font-semibold ${v.length>10?"text-[14px]":"text-[16px]"}`}>{v}</Text></View>)}
      </View>
    </View>
    <View class="flex-row gap-2">
      {[["储蓄率",s.savings],["日均支出",money(s.daily)],["日均笔数",s.frequency]].map(([label,v])=>
        <View class="flex-1 gap-1.5 bg-[#fdfdfc] border border-[#e4e4de] rounded-[13px] p-3">
          <Text class={muted+" text-[13px]"}>{label}</Text>
          <Text style={{numberOfLines:1}} adjustsFontSizeToFit minimumFontScale={0.68} class={ink+" font-semibold "+(v.length>9?"text-[15px]":"text-[19px]")}>{v}</Text>
        </View>)}
    </View>
    <View class={panel}><Text class={heading}>结余走势</Text><Trend summary={s}/></View>
    <View class={panel}>
      <View class="flex-row items-center justify-between"><Text class={heading}>支出分类</Text>
        <Text class="text-[#171917] text-base font-medium">{money(s.expense)}</Text></View>
      {s.categories.length ? <View class="flex-row items-center gap-3">
        <Ring summary={s}/>
        <View class="flex-1">{s.categories.map((c,i)=>
          <Button testID={"category-"+c.category} class="flex-row items-center gap-1.5 py-1.5 active:opacity-60"
            onPress={()=>p.open({name:c.category,start:s.start,end:s.today,category:c.category})}>
            <View class="size-2 rounded-full" style={{backgroundColor:colors[i%colors.length]}}/>
            <Text style={{numberOfLines:1}} adjustsFontSizeToFit minimumFontScale={0.68} class={ink+" flex-1 text-[14px]"}>{c.category}</Text>
            <Text class={ink+" text-[15px]"}>{money(c.cents)}</Text>
            <Text class="text-[#a1a69e] text-lg">›</Text>
          </Button>)}</View>
      </View>:<Text class={muted}>这段时间暂无消费</Text>}
      <View class="flex-row justify-between"><Text class={muted+" text-xs"}>到账退款</Text>
        <Text class={muted+" text-xs"}>{money(s.refund)}</Text></View>
    </View>
  </>;
}

function Feed(p:{app:AppCtx;scope:Scope|null;clear:()=>void}) {
  const kind=signal(p.scope?"消费":"全部"), query=signal(""), limit=signal(40);
  const rows=computed(()=>{
    const input=query().trim().toLowerCase(), filter=kind(), scope=p.scope;
    return p.app.store.entries().filter(e=>{
      if(scope&&(e.date<scope.start||e.date>scope.end||(scope.category&&e.category!==scope.category)))return false;
      if(filter!=="全部"&&kindLabel(e)!==filter)return false;
      return !input||[e.note,e.date,e.category,kindLabel(e),...e.tags].join(" ").toLowerCase().includes(input);
    }).sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt-a.createdAt);
  });
  return <>
    <View class="flex-row items-center rounded-full bg-[#e4e4e2] px-3 gap-1">
      <Glyph name="search"/><Input testID="search" onSubmit={()=>Keyboard.dismiss()} placeholder="搜索商户、分类、日期或备注" class="flex-1 text-base h-12 text-[#161817]"
        value={query()} onChange={(e:{value:string})=>{query.set(e.value);limit.set(40)}}/>
    </View>
    {p.scope?<Button class="flex-row justify-between items-center px-3 py-2" onPress={p.clear}>
      <Text class={ink+" font-semibold"}>{p.scope.name}</Text><Text class={ink}>清除筛选 ×</Text></Button>:null}
    <View class="rounded-[20px] px-4 py-4 bg-[#fdfdfc]">
      {p.scope?null:<View class="pb-3">{()=> <Segments labels={["全部","消费","收入","退款"]} selected={kind()} pick={v=>{kind.set(v);limit.set(40)}}/>}</View>}
      {()=>rows().length?rows().slice(0,limit()).map(e=>
        <Button testID={"entry-"+e.id} class="flex-row items-center gap-2 border-t border-[#e9e9e6] py-3.5 active:opacity-60"
          onPress={()=>p.app.nav.push({name:"edit",id:e.id})}>
          <View class="flex-1 gap-1">
            <Text style={{numberOfLines:1}} class="text-[17px] text-[#171917]">{e.note|| (e.kind==="income"?kindLabel(e):e.category||"转账")}</Text>
            <Text class={muted+" text-[13px]"}>{e.date+" · "+(e.category==="其他"&&e.kind==="income"?kindLabel(e):e.category||kindLabel(e))}</Text>
          </View>
          <Text class={(e.kind==="income"?ink:"text-[#171917]")+" text-[16px] font-medium"}>{money(e.cents)}</Text>
          <Text class="text-[#acafa9] text-xl">›</Text>
        </Button>):<Text class={muted+" py-8 text-center"}>暂无匹配的流水</Text>}
      {()=>rows().length>limit()?<Button class="py-4 items-center" onPress={()=>limit.set(limit()+40)}>
        <Text class={ink}>查看更多流水</Text></Button>:null}
    </View>
  </>;
}

function Section(p:{label:string;children?:JSX.Element}) {
  return <View class="gap-2"><Text class={muted+" ml-4 text-[16px] font-medium"}>{p.label}</Text>
    <View class="px-4 rounded-[20px] bg-[#fdfdfc]">{p.children}</View></View>;
}

function Item(p:{label:string;value?:string;press?:()=>void;id?:string}){
  const content=<View class="flex-row gap-3 items-center border-b border-[#ecece9] py-3.5">
    <Text class={(p.press?ink:"text-[#161815]")+" text-[17px] flex-1"}>{p.label}</Text>
    <Text class={muted+" text-base"}>{p.value??"›"}</Text>
  </View>;
  return p.press?<Button testID={p.id} class="active:opacity-60" onPress={p.press}>{content}</Button>:content;
}

function Sync(props:{app:AppCtx}){
  const app=props.app;
  const open=app.nav;
  return <View class="gap-6">
    <Section label="iCloud Drive">
      <Item label="状态" value="手动导入"/>
      <Item label="本机流水" value={app.store.entries().length+" 笔"}/>
      <Item label="已导入旧账" value={app.store.entries().filter(e=>e.source?.startsWith("legacy:")).length+" 笔"}/>
      <Item label="读取账本文件" id="go-data" press={()=>open.push({name:"data"})}/>
    </Section>
    <Text class={muted+" text-[13px] px-4 -mt-4"}>从 iCloud Drive 的「我的账本」文件夹选择账本.json。确认导入后只追加新记录，手机上的修改不会自动传回 Mac。</Text>
    <Section label="账本管理">
      <Item label="明细与高级筛选" press={()=>open.push({name:"details"})}/>
      <Item label="账户" id="tab-accounts" press={()=>open.push({name:"wallet"})}/>
      <Item label="收支统计" id="tab-stats" press={()=>open.push({name:"reports"})}/>
      <Item label="分类、预算与周期账单" id="tab-me" press={()=>open.push({name:"settings"})}/>
    </Section>
  </View>
}

export function Phone(props:{app:AppCtx}) {
  const app=props.app;
  const page=signal(0), period=signal<Period>("本月"), year=signal(todayString().slice(0,4));
  const scope=signal<Scope|null>(null);
  const jump=(s:Scope)=>{scope.set(s);page.set(1)};
  const add=()=>app.nav.push({name:"edit"});
  return <NavPage title="我的账本" headerVisible={false}>
    <View class="flex-1 bg-[#f5f4ef] pt-[env(safe-area-inset-top)]">
      {()=>{
        const index=page(),filter=scope();
        return <Scroll keyboardDismissMode="on-drag" testID="phone-scroll" keyboardShouldPersistTaps="handled" class="flex-1" contentClass="px-4 pt-4 pb-36 gap-4">
          <View class="flex-row gap-2 items-center">
            {index===0?<Glyph name="book"/>:null}
            <Text class={"flex-1 font-bold "+(index===0?ink+" text-[29px]":"text-[#161815] text-[32px]")}>{index===0?"我的账本":tabs[index]}</Text>
            {index!==2?<Button class="size-10 rounded-full items-center justify-center bg-[#ffffff] active:opacity-60"
              accessibilityLabel="记一笔" testID="fab-add" onPress={add}><Glyph name="plus"/></Button>:null}
            {index===0?<Button testID="cloud" accessibilityLabel="同步" class="size-10 rounded-full items-center justify-center bg-white" onPress={()=>page.set(2)}><Glyph name="cloud"/></Button>:null}
          </View>
          {index===0?<>
            {()=> <Segments labels={["本月","今年","累计"]} selected={period()} pick={v=>period.set(v as Period)}/>}
            {()=> <Summary entries={app.store.entries()} period={period()} open={jump}/>}
            {()=> <Heat entries={app.store.entries()} year={year()} select={v=>year.set(v)} open={jump}/>}
          </>:index===1?<Feed app={app} scope={filter} clear={()=>scope.set(null)}/>:<Sync app={app}/>}
        </Scroll>
      }}
      <View class="absolute bottom-3 mb-[env(keyboard-inset-height)] pb-[env(safe-area-inset-bottom)] left-0 right-0 items-center">
        <View class="flex-row w-[280px] bg-[#ffffffef] border border-[#e3e3df] shadow-lg rounded-full p-1.5">
          {tabs.map((label,i)=><Button testID={["tab-home","tab-flow","tab-sync"][i]} onPress={()=>{Keyboard.dismiss();scope.set(null);page.set(i)}}
            class="flex-1 rounded-full active:opacity-65">
            {()=> <View class={"items-center justify-center rounded-full h-[54px] "+(page()===i?"bg-[#e5e9e5]":"")}>
              <Glyph name={label} active={page()===i}/><Text class={"text-[11px] font-semibold "+(page()===i?ink:"text-[#252723]")}>{label}</Text>
            </View>}
          </Button>)}
        </View>
      </View>
    </View>
  </NavPage>
}
