import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { type AppCtx } from "../context";
import { categoryIcon, dayLabel, type Entry, formatCents, groupByDay } from "../ledger";
import { amountClass, signedAmount } from "../ui";

/** 按天分组的账目列表；点一行进入编辑。 */
export function EntryList(props: { app: AppCtx; entries: Entry[]; empty?: string }) {
  // 在函数里读 props.entries，列表才会随数据变化重建。
  return (
    <View>
      {() => {
        const entries = props.entries;
        const empty = props.empty;
        return <EntryGroups app={props.app} entries={entries} empty={empty} />;
      }}
    </View>
  );
}

function EntryGroups(props: { app: AppCtx; entries: Entry[]; empty?: string }) {
  const { store, nav } = props.app;
  const groups = groupByDay(props.entries);
  if (!groups.length) {
    return (
      <View class="items-center gap-2 py-10">
        <Text class="text-3xl">🧾</Text>
        <Text class="text-sm text-muted-foreground">{props.empty ?? "还没有记录"}</Text>
      </View>
    );
  }
  return (
    <View class="gap-3">
      {groups.map((g) => (
        <View class="overflow-hidden rounded-(--radius) border border-border bg-card">
          <View class="flex-row items-center justify-between bg-muted/50 px-4 py-2">
            <Text class="text-sm font-medium text-foreground">{dayLabel(g.date)}</Text>
            <Text class="text-xs text-muted-foreground">
              {[g.expense ? `支 ${formatCents(g.expense)}` : "", g.income ? `收 ${formatCents(g.income)}` : ""].filter(Boolean).join("  ")}
            </Text>
          </View>
          {g.entries.map((e) => {
            const cats = store.categories();
            const title = e.kind === "transfer" ? `${store.accountName(e.accountId)} → ${store.accountName(e.toAccountId)}` : e.category;
            const sub = [e.kind === "transfer" ? "转账" : store.accountName(e.accountId), e.note, ...e.tags.map((t) => `#${t}`), e.source ? "📧" : "", e.recurringId ? "🔁" : ""]
              .filter(Boolean)
              .join(" · ");
            return (
              <Button
                testID={`entry-${e.id}`}
                accessibilityLabel={`${title} ${formatCents(e.cents)}`}
                onPress={() => nav.push({ name: "edit", id: e.id })}
                class="flex-row items-center gap-3 border-t border-border px-4 py-3 active:bg-accent"
              >
                <View class="size-9 items-center justify-center rounded-full bg-secondary">
                  <Text class="text-lg">{categoryIcon(cats, e.kind, e.category)}</Text>
                </View>
                <View class="flex-1 gap-0.5">
                  <Text class="text-base text-foreground">{title}</Text>
                  <Text class="text-xs text-muted-foreground line-clamp-1">{sub}</Text>
                </View>
                <Text class={amountClass(e.kind)}>{signedAmount(e.kind, e.cents)}</Text>
              </Button>
            );
          })}
        </View>
      ))}
    </View>
  );
}
