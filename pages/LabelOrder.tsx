import { signal, Text, View } from "nsh";
import { Button, Card, Chip, TextInput } from "../ui";
import { channelLabel, entryWhen, formatCents, parseTags, type Entry } from "../ledger";
import { editable, userTags, allowed } from "../drive";
import type { AppCtx } from "../context";

export function LabelOrder(props:{app:AppCtx;entry?:Entry}) {
  const app=props.app, e=props.entry;
  if(!e)return <Text class="text-muted-foreground">订单不存在</Text>;
  const {drive}=app.cloud;
  const current=drive.pending().find(p=>p.entryId===e.id);
  const category=signal(e.category), tags=signal(userTags(e).join(" ")), error=signal(""), busy=signal(false);
  const note=signal(e.note);
  const suggest=()=>category()==="其他" && !parseTags(tags()).length && !!note().trim()
    && (note().trim()!==e.note || userTags(e).length>0);
  const submit=async()=>{
    if(busy())return;
    busy.set(true);
    try{
      if(note().trim().length>500)throw Error("备注最多 500 个字符");
      await drive.submit(e,category(),parseTags(tags()),note().trim()===e.note?undefined:note().trim());
      if(app.cloud.enabled())void app.cloud.syncNow();
      app.nav.pop();
    }catch(err){error.set(String(err));busy.set(false)}
  };
  return <View class="gap-4">
    <Card title={e.note||e.category}>
      <Text class="text-3xl font-bold text-foreground tabular-nums">{`¥${formatCents(e.cents)}`}</Text>
      <Text class="text-sm text-muted-foreground">{[entryWhen(e), channelLabel(e.channel), app.store.accountName(e.accountId), e.category].filter(Boolean).join(" · ")}</Text>
      <Text class="text-sm text-muted-foreground">{e.tags.map(t=>"#"+t).join(" ")}</Text>
    </Card>
    {current ? <Card title="等待 Mac 确认"><Text class="text-foreground">{[current.category,...current.tags,current.note].filter(Boolean).join(" · ")}</Text></Card>
      : editable(e) ? <Card title="分类、标签和备注">
        <View class="flex-row flex-wrap gap-2">
          {app.store.categories().filter(c=>c.kind===e.kind && !c.archived && allowed(app.store.book(),e,c.name)).map(c=>
            <Chip testID={"label-"+c.name} label={c.name} selected={category()===c.name} onPress={()=>category.set(c.name)}/>)}
        </View>
        <TextInput testID="label-tags" value={tags()} placeholder="标签用空格分隔" onChange={x=>tags.set(x.value)}/>
        <Text class="text-sm font-medium text-foreground">备注</Text>
        <TextInput testID="label-note" value={note()} placeholder="例如，和同事吃午饭" onChange={x=>note.set(x.value)}/>
        <Text class="text-sm text-muted-foreground">{suggest()?"Mac 将根据备注自动分类，无法判断时保留「其他」。":e.needsCategory?"Mac 正在等待 AI 分类。":"保留「其他」且不填标签时，修改备注可让 AI 自动分类。"}</Text>
        {()=>error()?<Text class="text-destructive">{error()}</Text>:null}
        <Button testID="submit-label" variant="primary" label={suggest()?"提交并自动分类":"提交给 Mac"} disabled={busy()} onPress={()=>void submit()}/>
      </Card> : <Text class="text-sm text-muted-foreground">仅「其他」分类的订单可在手机打标。</Text>}
  </View>;
}
