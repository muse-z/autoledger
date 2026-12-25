import { signal, Text, View } from "nsh";
import { cloudStatusText } from "../cloud";
import { type AppCtx } from "../context";
import { entryWhen } from "../ledger";
import { Button, Card, Icon, type IconName, type IconTone } from "../ui";

const STATE_ICON: Record<string, { icon: IconName; tone: IconTone }> = {
  off: { icon: "cloud-off", tone: "muted-foreground" },
  checking: { icon: "refresh-cw", tone: "muted-foreground" },
  syncing: { icon: "refresh-cw", tone: "primary" },
  synced: { icon: "cloud", tone: "income" },
  unavailable: { icon: "cloud-off", tone: "warning" },
  error: { icon: "cloud-off", tone: "destructive" },
};

/** 一行同步状态：图标 + 文字。侧栏和设置页共用。 */
export function CloudStatusLine(props: { app: AppCtx; size?: "sm" | "md" }) {
  const c = props.app.cloud;
  return (
    <View class="flex-row items-center gap-1.5">
      <Icon name={STATE_ICON[c.state()].icon} size={props.size === "sm" ? "xs" : "sm"} tone={STATE_ICON[c.state()].tone} />
      <Text testID="cloud-status" class={`${props.size === "sm" ? "text-xs" : "text-sm"} shrink text-muted-foreground line-clamp-2`}>
        {cloudStatusText(c.state(), c.message(), c.lastSyncAt())}
      </Text>
    </View>
  );
}

export function SyncPage(props: { app: AppCtx }) {
  const c = props.app.cloud;
  const drive = c.drive;
  const busy = () => c.state() === "checking" || c.state() === "syncing";
  if(drive.active()) return <DrivePage app={props.app}/>;
  return (
    <View class="gap-4">
      <Card>
        <View class="flex-row items-center gap-3">
          <View class="size-10 items-center justify-center rounded-full bg-primary-soft">
            <Icon name="cloud" size="md" tone="primary-soft-foreground" />
          </View>
          <View class="flex-1 gap-0.5">
            <Text class="text-base font-semibold text-foreground">iCloud 同步</Text>
            <Text class="text-xs text-muted-foreground">在登录同一 Apple ID 的 iPhone、iPad 和 Mac 之间同步账本</Text>
          </View>
        </View>
        <CloudStatusLine app={props.app} />
        {() =>
          c.enabled() ? (
            <View class="flex-row flex-wrap gap-2">
              <Button testID="cloud-sync-now" variant="primary" icon="refresh-cw" label="立即同步" busy={busy()} disabled={busy()} onPress={() => void c.syncNow()} />
              <Button testID="cloud-toggle" variant="outline" icon="cloud-off" label="关闭同步" onPress={() => c.setEnabled(false)} />
            </View>
          ) : (
            <Button testID="cloud-toggle" variant="primary" icon="cloud" label="开启 iCloud 同步" class="self-start" onPress={() => c.setEnabled(true)} />
          )
        }
      </Card>
      <Card title="说明">
        <Text class="text-sm text-muted-foreground">账本保存在你自己 iCloud 账号的私有数据库里（CloudKit），只有登录同一 Apple ID 的设备能看到，不占用 iCloud 云盘的文件空间。</Text>
        <Text class="text-sm text-muted-foreground">每一笔记录单独同步：两台设备改了同一笔时，以最后修改的为准；删除会同步到所有设备。离线时的修改会在联网后自动合并。</Text>
        <Text class="text-sm text-muted-foreground">每台设备都需要在系统设置里登录 iCloud。关闭同步不会删除任何数据；退出或切换 iCloud 账号时同步会自动关闭。</Text>
      </Card>
    </View>
  );
}

function DrivePage(props:{app:AppCtx}) {
  const c=props.app.cloud, d=c.drive, err=signal(""), busy=signal(false);
  const run=async(fn:()=>Promise<void>)=>{
    if(busy())return;
    busy.set(true);err.set("");
    try{await fn(); if(c.enabled())await c.syncNow();else c.setEnabled(true)}
    catch(e){err.set(String(e))}finally{busy.set(false)}
  };
  return <View class="gap-4">
    <Card title="iCloud Drive 文件同步">
      <CloudStatusLine app={props.app}/>
      <Text class="text-sm text-muted-foreground">{d.phone
        ? "请选择 iCloud Drive 中的「我的账本」文件夹。Mac 负责记账，手机只提交「其他」订单的分类、标签和备注。"
        : "此 Mac 保存主账本。手机提交的分类、标签和备注通过校验后自动合并，冲突请在下方处理。"}</Text>
      {d.phone?<Button testID="choose-folder" label={d.linked()?"重新选择文件夹":"选择账本文件夹"} icon="cloud" onPress={()=>void run(d.choose)}/>:null}
      <View class="flex-row gap-2">
        {()=>c.enabled()?<Button variant="primary" testID="cloud-sync-now" label="立即同步" disabled={!d.linked()||busy()||c.state()==="syncing"} onPress={()=>void c.syncNow()}/>:null}
        <Button testID="cloud-toggle" label={c.enabled()?"暂停同步":"开启文件同步"} onPress={()=>c.setEnabled(!c.enabled())}/>
      </View>
      {()=>err()?<Text class="text-destructive">{err()}</Text>:null}
      <Text class="text-sm text-muted-foreground">{d.phone
        ? "每次打开应用刷新一次；之后回到应用或一直开着时，距上次刷新超过 5 分钟会再刷新。想马上看到最新数据可以点「立即同步」。文件到达的时间取决于 iCloud Drive。"
        : "打开应用、返回前台和前台使用期间每分钟同步。文件到达另一端的时间取决于 iCloud Drive。"}</Text>
    </Card>
    {d.phone?<Card title="待确认">
      <Text class="text-foreground">{`${d.pending().length} 笔等待 Mac 处理`}</Text>
      <Text class="text-muted-foreground">{d.notice()}</Text>
    </Card>:<Card title="分类冲突">
      {()=>!d.conflicts().length?<Text class="text-muted-foreground">没有待处理的冲突</Text>:d.conflicts().map(p=>{
        const e=props.app.store.realEntries().find(e=>e.id===p.entryId);
        return <View class="gap-2 py-2">
          <Text class="text-foreground">{e?`${entryWhen(e)} · ${e.note} · ¥${(e.cents/100).toFixed(2)}`:"订单已删除"}</Text>
          <Text class="text-muted-foreground">{e?["Mac",e.category,...e.tags].join(" · "):""}</Text>
          <Text class="text-foreground">{["手机",p.category,...p.tags,p.note].filter(Boolean).join(" · ")}</Text>
          <View class="flex-row gap-2">
            <Button label="保留 Mac" onPress={()=>void run(()=>d.resolve(p,false))}/>
            {e?.category==="其他"?<Button label="采用手机打标" onPress={()=>void run(()=>d.resolve(p,true))}/>:null}
          </View>
        </View>;
      })}
    </Card>}
  </View>;
}
