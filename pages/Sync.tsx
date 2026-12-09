import { Text, View } from "nsh";
import { cloudStatusText } from "../cloud";
import { type AppCtx } from "../context";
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
  const busy = () => c.state() === "checking" || c.state() === "syncing";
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
