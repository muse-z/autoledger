import { signal, Text, View } from "nsh";
import { Button, Card, Chip, TextInput } from "../ui";
import { formatCents, parseTags, type Entry } from "../ledger";
import { editable, userTags, allowed } from "../drive";
import type { AppCtx } from "../context";

export function LabelOrder(props:{app:AppCtx;entry?:Entry}) {
  const app=props.app, e=props.entry;
  if(!e)return <Text class="text-muted-foreground">订单不存在</Text>;
  const {drive}=app.cloud;
  const current=drive.pending().find(p=>p.entryId===e.id);
  const category=signal(e.category), tags=signal(userTags(e).join(" ")), error=signal(""), busy=signal(false);
  const submit=async()=>{
    if(busy())return;
    busy.set(true);
    try{
      await drive.submit(e,category(),parseTags(tags()));
      if(app.cloud.enabled())void app.cloud.syncNow();
      app.nav.pop();
    }catch(err){error.set(String(err));busy.set(false)}
  };
  return <View class="gap-4">
    <Card title={e.note||e.category}>
      <Text class="text-3xl font-bold text-foreground tabular-nums">{`¥${formatCents(e.cents)}`}</Text>
      <Text class="text-sm text-muted-foreground">{`${e.date} · ${app.store.accountName(e.accountId)} · ${e.category}`}</Text>
      <Text class="text-sm text-muted-foreground">{e.tags.map(t=>"#"+t).join(" ")}</Text>
    </Card>
    {current ? <Card title="等待 Mac 确认"><Text class="text-foreground">{[current.category,...current.tags].join(" · ")}</Text></Card>
      : editable(e) ? <Card title="分类和标签">
        <View class="flex-row flex-wrap gap-2">
          {app.store.categories().filter(c=>c.kind===e.kind && !c.archived && allowed(app.store.book(),e,c.name)).map(c=>
            <Chip testID={"label-"+c.name} label={c.name} selected={category()===c.name} onPress={()=>category.set(c.name)}/>)}
        </View>
        <TextInput testID="label-tags" value={tags()} placeholder="标签用空格分隔" onChange={x=>tags.set(x.value)}/>
        <Text class="text-sm text-muted-foreground">仅提交分类和标签，Mac 确认后更新账本。</Text>
        {()=>error()?<Text class="text-destructive">{error()}</Text>:null}
        <Button testID="submit-label" variant="primary" label="提交给 Mac" disabled={busy()} onPress={()=>void submit()}/>
      </Card> : <Text class="text-sm text-muted-foreground">仅「其他」分类的订单可在手机打标。</Text>}
  </View>;
}
