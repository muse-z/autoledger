import { computed, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { type AppCtx } from "../context";
import {
  allTags,
  budgetStatus,
  EMPTY_FILTER,
  entriesOfMonth,
  type Filter,
  filterEntries,
  formatCents,
  isFilterActive,
  monthLabel,
  shiftMonth,
  summarize,
  type TxKind,
} from "../ledger";
import { Card, Chip, inputClass, LinkButton, ProgressBar } from "../ui";
import { EntryList } from "./EntryList";

const KIND_FILTERS: { value: TxKind | "all"; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "expense", label: "支出" },
  { value: "income", label: "收入" },
  { value: "transfer", label: "转账" },
];

export function MonthSwitcher(props: { app: AppCtx; title?: string }) {
  const { month } = props.app;
  return (
    <View class="flex-row items-center justify-between">
      <Button testID="prev-month" accessibilityLabel="上个月" onPress={() => month.update((m) => shiftMonth(m, -1))} class="rounded-md px-3 py-1 active:bg-accent">
        <Text class="text-xl text-foreground">‹</Text>
      </Button>
      <Text testID="month-label" class="text-lg font-semibold text-foreground">{`${props.title ?? ""}${monthLabel(month())}`}</Text>
      <Button testID="next-month" accessibilityLabel="下个月" onPress={() => month.update((m) => shiftMonth(m, 1))} class="rounded-md px-3 py-1 active:bg-accent">
        <Text class="text-xl text-foreground">›</Text>
      </Button>
    </View>
  );
}

export function HomePage(props: { app: AppCtx }) {
  const { store, month, filter } = props.app;
  const searching = signal(false);
  const monthEntries = computed(() => entriesOfMonth(store.entries(), month()));
  const summary = computed(() => summarize(monthEntries()));
  const totalBudget = computed(() => budgetStatus(store.book().budget, monthEntries()).find((l) => l.category === null));
  const active = computed(() => isFilterActive(filter()));
  /** 有筛选条件时在全部月份里找。 */
  const shown = computed(() => (active() ? filterEntries(store.entries(), filter(), store.accounts()) : monthEntries()));
  const shownSummary = computed(() => summarize(shown()));
  const setFilter = (patch: Partial<Filter>) => filter.set({ ...filter(), ...patch });

  return (
    <View class="gap-4">
      {() =>
        active() ? null : (
          <Card>
            <MonthSwitcher app={props.app} />
            <View class="flex-row justify-between">
              <View class="gap-1">
                <Text class="text-xs text-muted-foreground">支出</Text>
                <Text testID="sum-expense" class="text-2xl font-semibold text-foreground">{formatCents(summary().expense)}</Text>
              </View>
              <View class="items-center gap-1">
                <Text class="text-xs text-muted-foreground">收入</Text>
                <Text testID="sum-income" class="text-2xl font-semibold text-emerald-600">{formatCents(summary().income)}</Text>
              </View>
              <View class="items-end gap-1">
                <Text class="text-xs text-muted-foreground">结余</Text>
                <Text testID="sum-balance" class="text-2xl font-semibold text-foreground">{formatCents(summary().balance)}</Text>
              </View>
            </View>
            {() => {
              const b = totalBudget();
              if (!b) return null;
              const left = b.budget - b.spent;
              return (
                <Button onPress={() => props.app.nav.push({ name: "budget" })} class="gap-1.5 active:opacity-80">
                  <View class="flex-row justify-between">
                    <Text class="text-xs text-muted-foreground">{`月预算 ${formatCents(b.budget)}`}</Text>
                    <Text testID="budget-left" class={left < 0 ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                      {left < 0 ? `已超支 ${formatCents(-left)}` : `剩余 ${formatCents(left)}`}
                    </Text>
                  </View>
                  <ProgressBar ratio={b.ratio} />
                </Button>
              );
            }}
          </Card>
        )
      }

      {/* 搜索与筛选 */}
      <View class="gap-2">
        <View class="flex-row items-center gap-2">
          <Input
            testID="search"
            placeholder="搜索备注、分类、标签、金额"
            value={filter().text}
            onChange={(e: { value: string }) => setFilter({ text: e.value })}
            class={`flex-1 ${inputClass}`}
          />
          <Button testID="toggle-filter" selected={searching()} onPress={() => searching.set(!searching())} class="group rounded-md border border-border px-3 py-2 active:bg-accent selected:bg-secondary">
            <Text class="text-sm text-foreground">筛选</Text>
          </Button>
          {() => (active() ? <LinkButton testID="clear-filter" label="清除" onPress={() => filter.set(EMPTY_FILTER)} /> : null)}
        </View>
        {() =>
          searching() ? (
            <Card>
              <View class="flex-row flex-wrap gap-2">
                {KIND_FILTERS.map((k) => (
                  <Chip testID={`filter-kind-${k.value}`} label={k.label} selected={filter().kind === k.value} onPress={() => setFilter({ kind: k.value })} />
                ))}
              </View>
              <Text class="text-xs text-muted-foreground">账户</Text>
              <View class="flex-row flex-wrap gap-2">
                <Chip label="全部" selected={filter().accountId === "all"} onPress={() => setFilter({ accountId: "all" })} />
                {store.accounts().map((a) => (
                  <Chip label={a.name} selected={filter().accountId === a.id} onPress={() => setFilter({ accountId: a.id })} />
                ))}
              </View>
              <Text class="text-xs text-muted-foreground">分类</Text>
              <View class="flex-row flex-wrap gap-2">
                <Chip label="全部" selected={filter().category === "all"} onPress={() => setFilter({ category: "all" })} />
                {[...new Set(store.categories().map((c) => c.name))].map((c) => (
                  <Chip testID={`filter-cat-${c}`} label={c} selected={filter().category === c} onPress={() => setFilter({ category: c })} />
                ))}
              </View>
              {() => {
                const tags = allTags(store.entries());
                return tags.length ? (
                  <>
                    <Text class="text-xs text-muted-foreground">标签</Text>
                    <View class="flex-row flex-wrap gap-2">
                      <Chip label="全部" selected={filter().tag === "all"} onPress={() => setFilter({ tag: "all" })} />
                      {tags.map((t) => (
                        <Chip label={`#${t}`} selected={filter().tag === t} onPress={() => setFilter({ tag: t })} />
                      ))}
                    </View>
                  </>
                ) : null;
              }}
            </Card>
          ) : null
        }
        {() =>
          active() ? (
            <Text testID="filter-summary" class="text-sm text-muted-foreground">
              {`找到 ${shown().length} 笔 · 支出 ${formatCents(shownSummary().expense)} · 收入 ${formatCents(shownSummary().income)}`}
            </Text>
          ) : null
        }
      </View>

      {() =>
        !store.loaded() ? (
          <Text class="text-sm text-muted-foreground">加载中…</Text>
        ) : (
          <EntryList app={props.app} entries={shown()} empty={active() ? "没有符合条件的记录" : "这个月还没有记录，点右下角 ＋ 记一笔"} />
        )
      }
    </View>
  );
}
