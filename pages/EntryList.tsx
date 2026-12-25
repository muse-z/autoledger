import { Text, View } from "nsh";
import { type AppCtx } from "../context";
import { categoryIcon, channelLabel, dayLabel, type Entry, entryTime, formatCents, groupByDay } from "../ledger";
import { amountClass, Card, Empty, enterUp, Icon, IconBadge, Pressable, signedAmount } from "../ui";

/** 按天分组的账目列表；点一行进入编辑。电脑端是表格。 */
export function EntryList(props: { app: AppCtx; entries: Entry[]; empty?: string; emptyHint?: string }) {
  // 在函数里读 props.entries，列表才会随数据变化重建。
  return (
    <View>
      {() => {
        const entries = props.entries;
        if (!entries.length) return <Empty icon="receipt" title={props.empty ?? "还没有记录"} hint={props.emptyHint} />;
        return props.app.desktop ? <EntryTable app={props.app} entries={entries} /> : <EntryGroups app={props.app} entries={entries} />;
      }}
    </View>
  );
}

function titleOf(app: AppCtx, e: Entry): string {
  return e.kind === "transfer" ? `${app.store.accountName(e.accountId)} → ${app.store.accountName(e.toAccountId)}` : e.category;
}

function Marks(props: { e: Entry }) {
  return (
    <>
      {props.e.source ? <Icon name="mail" size="xs" tone="muted-foreground" /> : null}
      {props.e.recurringId ? <Icon name="repeat" size="xs" tone="muted-foreground" /> : null}
    </>
  );
}

// ---------- 手机端：按天分组 ----------

function EntryGroups(props: { app: AppCtx; entries: Entry[] }) {
  const { store, nav } = props.app;
  const groups = groupByDay(props.entries);
  return (
    <View class="gap-4">
      {groups.map((g, gi) => {
        const m = enterUp(gi);
        return (
          <View class="gap-2" style={m.style}>
            <View class="flex-row items-center justify-between px-1">
              <Text class="text-xs font-medium text-muted-foreground">{dayLabel(g.date)}</Text>
              <Text class="text-xs tabular-nums text-muted-foreground">
                {[g.expense ? `支 ${formatCents(g.expense)}` : "", g.income ? `收 ${formatCents(g.income)}` : "", g.refund ? `退 ${formatCents(g.refund)}` : ""].filter(Boolean).join("   ")}
              </Text>
            </View>
            <Card flush class="overflow-hidden">
              {g.entries.map((e) => {
                const title = titleOf(props.app, e);
                const sub = [e.kind === "transfer" ? "转账" : store.accountName(e.accountId), e.note, ...e.tags.map((t) => `#${t}`)].filter(Boolean).join(" · ");
                return (
                  <Pressable
                    testID={`entry-${e.id}`}
                    accessibilityLabel={`${title} ${formatCents(e.cents)}`}
                    onPress={() => nav.push({ name: "edit", id: e.id })}
                    class="flex-row items-center gap-3 border-t border-border px-4 py-3 first:border-t-0"
                  >
                    <IconBadge icon={categoryIcon(store.categories(), e.kind, e.category)} tone={e.kind === "income" ? "income" : e.kind === "transfer" ? "neutral" : "primary"} />
                    <View class="flex-1 gap-0.5">
                      <Text class="text-sm font-medium text-foreground line-clamp-1">{title}</Text>
                      <View class="flex-row items-center gap-1">
                        <Text class="shrink text-xs text-muted-foreground line-clamp-1">{sub}</Text>
                        <Marks e={e} />
                      </View>
                    </View>
                    <View class="items-end gap-0.5">
                      <Text class={amountClass(e.kind, "text-base")}>{signedAmount(e.kind, e.cents)}</Text>
                      {entryTime(e) || e.channel ? (
                        <Text class="text-xs tabular-nums text-muted-foreground">{[entryTime(e), channelLabel(e.channel)].filter(Boolean).join(" · ")}</Text>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </Card>
          </View>
        );
      })}
    </View>
  );
}

// ---------- 电脑端：表格 ----------

const COL = { date: "w-24", time: "w-16", cat: "w-28", account: "w-32", amount: "w-28 items-end" } as const;

/** 账户一栏：账户名，后面跟支付来源（和账户同名时不重复写）。 */
function accountCell(app: AppCtx, e: Entry): string {
  if (e.kind === "transfer") return `${app.store.accountName(e.accountId)} → ${app.store.accountName(e.toAccountId)}`;
  const account = app.store.accountName(e.accountId);
  const channel = channelLabel(e.channel);
  return channel && channel !== account ? `${account} · ${channel}` : account;
}

function EntryTable(props: { app: AppCtx; entries: Entry[] }) {
  const { store, nav } = props.app;
  const groups = groupByDay(props.entries);
  const m = enterUp();
  return (
    <Card flush class="overflow-hidden">
      <View style={m.style}>
        <View class="h-9 flex-row items-center gap-4 border-b border-border bg-muted/50 px-4">
          <Text class={`${COL.date} text-xs font-medium text-muted-foreground`}>日期</Text>
          <Text class={`${COL.time} text-xs font-medium text-muted-foreground`}>时间</Text>
          <Text class={`${COL.cat} text-xs font-medium text-muted-foreground`}>分类</Text>
          <Text class={`${COL.account} text-xs font-medium text-muted-foreground`}>账户 · 来源</Text>
          <Text class="min-w-20 flex-1 text-xs font-medium text-muted-foreground">备注</Text>
          <Text class={`${COL.amount} text-right text-xs font-medium text-muted-foreground`}>金额</Text>
        </View>
        {groups.map((g) =>
          g.entries.map((e, i) => (
            <Pressable
              testID={`entry-${e.id}`}
              accessibilityLabel={`${titleOf(props.app, e)} ${formatCents(e.cents)}`}
              onPress={() => nav.push({ name: "edit", id: e.id })}
              class={`h-11 flex-row items-center gap-4 px-4 ${i === 0 ? "border-t border-border first:border-t-0" : ""}`}
            >
              <Text class={`${COL.date} text-xs tabular-nums text-foreground`}>{i === 0 ? dayLabel(g.date) : ""}</Text>
              <Text class={`${COL.time} text-xs tabular-nums text-muted-foreground`}>{entryTime(e)}</Text>
              <View class={`${COL.cat} flex-row items-center gap-2`}>
                <IconBadge size="sm" icon={categoryIcon(store.categories(), e.kind, e.category)} tone={e.kind === "income" ? "income" : e.kind === "transfer" ? "neutral" : "primary"} />
                <Text class="shrink text-sm text-foreground line-clamp-1">{e.kind === "transfer" ? "转账" : e.category}</Text>
              </View>
              <Text class={`${COL.account} text-sm text-muted-foreground line-clamp-1`}>{accountCell(props.app, e)}</Text>
              <View class="min-w-20 flex-1 flex-row items-center gap-1.5">
                <Text class="shrink text-sm text-muted-foreground line-clamp-1">{[e.note, ...e.tags.map((t) => `#${t}`)].filter(Boolean).join("  ")}</Text>
                <Marks e={e} />
              </View>
              <View class={COL.amount}>
                <Text class={amountClass(e.kind)}>{signedAmount(e.kind, e.cents)}</Text>
              </View>
            </Pressable>
          )),
        )}
      </View>
    </Card>
  );
}
