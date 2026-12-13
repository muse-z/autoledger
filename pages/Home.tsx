import { type Accessor, computed, type JSX, signal, type Signal, Text, View, windowSize } from "nsh";
import { type AppCtx } from "../context";
import {
  allTags,
  budgetStatus,
  byCategory,
  categoryIcon,
  EMPTY_FILTER,
  entriesOfMonth,
  type Entry,
  type Filter,
  filterEntries,
  formatCents,
  isFilterActive,
  monthLabel,
  shiftMonth,
  summarize,
  type TxKind,
} from "../ledger";
import { Button, Card, Chip, IconBadge, IconButton, ProgressBar, Stat, TextInput } from "../ui";
import { EntryList } from "./EntryList";

const KIND_FILTERS: { value: Filter["kind"]; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "expense", label: "支出" },
  { value: "income", label: "收入" },
  { value: "refund", label: "退款" },
  { value: "transfer", label: "转账" },
];

/** 月份切换。onPrimary 用在橙色卡片上。 */
export function MonthSwitcher(props: { app: AppCtx; onPrimary?: boolean }) {
  const { month } = props.app;
  return (
    <View class="flex-row items-center gap-1">
      <IconButton testID="prev-month" icon="chevron-left" size="sm" variant={props.onPrimary ? "primary" : "ghost"} accessibilityLabel="上个月" onPress={() => month.update((m) => shiftMonth(m, -1))} />
      <Text testID="month-label" class={`min-w-24 text-center text-base font-semibold tabular-nums ${props.onPrimary ? "text-primary-foreground" : "text-foreground"}`}>
        {monthLabel(month())}
      </Text>
      <IconButton testID="next-month" icon="chevron-right" size="sm" variant={props.onPrimary ? "primary" : "ghost"} accessibilityLabel="下个月" onPress={() => month.update((m) => shiftMonth(m, 1))} />
    </View>
  );
}

function FilterPanel(props: { app: AppCtx; setFilter: (patch: Partial<Filter>) => void }) {
  const { store, filter } = props.app;
  const set = props.setFilter;
  const group = (label: string, body: JSX.Element) => (
    <View class="gap-2">
      <Text class="text-xs font-medium text-muted-foreground">{label}</Text>
      <View class="flex-row flex-wrap gap-2">{body}</View>
    </View>
  );
  return (
    <Card>
      {group(
        "类型",
        KIND_FILTERS.map((k) => <Chip testID={`filter-kind-${k.value}`} label={k.label} selected={filter().kind === k.value} onPress={() => set({ kind: k.value })} />),
      )}
      {group("账户", [
        <Chip label="全部" selected={filter().accountId === "all"} onPress={() => set({ accountId: "all" })} />,
        ...store.accounts().map((a) => <Chip label={a.name} selected={filter().accountId === a.id} onPress={() => set({ accountId: a.id })} />),
      ])}
      {group("分类", [
        <Chip label="全部" selected={filter().category === "all"} onPress={() => set({ category: "all" })} />,
        ...[...new Set(store.categories().map((c) => c.name))].map((c) => (
          <Chip testID={`filter-cat-${c}`} label={c} selected={filter().category === c} onPress={() => set({ category: c })} />
        )),
      ])}
      {() => {
        const tags = allTags(store.entries());
        return tags.length
          ? group("标签", [
              <Chip label="全部" selected={filter().tag === "all"} onPress={() => set({ tag: "all" })} />,
              ...tags.map((t) => <Chip label={`#${t}`} selected={filter().tag === t} onPress={() => set({ tag: t })} />),
            ])
          : null;
      }}
    </Card>
  );
}

/** 搜索框 + 筛选开关 + 清除。 */
function SearchBar(props: { app: AppCtx; searching: Accessor<boolean>; toggle: () => void; active: Accessor<boolean>; setFilter: (patch: Partial<Filter>) => void; class?: string }) {
  const { filter } = props.app;
  return (
    <View class={`flex-row items-center gap-2 ${props.class ?? ""}`}>
      <TextInput testID="search" placeholder="搜索备注、分类、标签、金额" value={filter().text} onChange={(e) => props.setFilter({ text: e.value })} class="flex-1" />
      <IconButton testID="toggle-filter" icon="sliders-horizontal" variant={props.searching() ? "primary" : "outline"} accessibilityLabel="筛选" onPress={props.toggle} />
      {() => (props.active() ? <Button testID="clear-filter" variant="link" size="sm" label="清除" onPress={() => props.app.filter.set(EMPTY_FILTER)} /> : null)}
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
  const ctx: HomeCtx = { app: props.app, searching, active, shown, shownSummary, summary, totalBudget, monthEntries, setFilter };
  return props.app.desktop ? <DesktopHome ctx={ctx} /> : <MobileHome ctx={ctx} />;
}

interface HomeCtx {
  app: AppCtx;
  searching: Signal<boolean>;
  active: Accessor<boolean>;
  shown: Accessor<Entry[]>;
  shownSummary: Accessor<ReturnType<typeof summarize>>;
  summary: Accessor<ReturnType<typeof summarize>>;
  totalBudget: Accessor<ReturnType<typeof budgetStatus>[number] | undefined>;
  monthEntries: Accessor<Entry[]>;
  setFilter: (patch: Partial<Filter>) => void;
}

const emptyText = (c: HomeCtx) => (c.active() ? "没有符合条件的记录" : "这个月还没有记录");

function FilterSummary(props: { c: HomeCtx }) {
  const c = props.c;
  return (
    <>
      {() =>
        c.active() ? (
          <Text testID="filter-summary" class="px-1 text-sm text-muted-foreground">
            {`${c.app.filter().range ? c.app.filter().range!.name + " · " : ""}找到 ${c.shown().length} 笔 · 支出 ${formatCents(c.shownSummary().expense)} · 收入 ${formatCents(c.shownSummary().income)}${c.shownSummary().refund ? " · 退款 " + formatCents(c.shownSummary().refund) : ""}`}
          </Text>
        ) : null
      }
    </>
  );
}

// ---------- 手机端 ----------

function MobileHome(props: { ctx: HomeCtx }) {
  const c = props.ctx;
  const { app } = c;
  return (
    <View class="gap-4">
      {() =>
        c.active() ? null : (
          <View class="gap-4 rounded-(--radius) bg-primary p-5">
            <View class="flex-row items-center justify-between">
              <Text class="text-sm font-medium text-primary-foreground">本月支出</Text>
              <MonthSwitcher app={app} onPrimary />
            </View>
            <Text testID="sum-expense" class="text-4xl font-bold tabular-nums text-primary-foreground">{formatCents(c.summary().expense)}</Text>
            <View class="flex-row gap-8">
              <View class="gap-0.5">
                <Text class="text-xs text-primary-foreground/75">收入</Text>
                <Text testID="sum-income" class="text-base font-semibold tabular-nums text-primary-foreground">{formatCents(c.summary().income)}</Text>
              </View>
              <View class="gap-0.5">
                <Text class="text-xs text-primary-foreground/75">结余</Text>
                <Text testID="sum-balance" class="text-base font-semibold tabular-nums text-primary-foreground">{formatCents(c.summary().balance)}</Text>
              </View>
            </View>
            {() => {
              const b = c.totalBudget();
              if (!b) return null;
              const left = b.budget - b.spent;
              return (
                <View class="gap-1.5 rounded-(--radius-inner) bg-primary-foreground/15 p-3">
                  <View class="flex-row justify-between">
                    <Text class="text-xs text-primary-foreground/85">{`月预算 ${formatCents(b.budget)}`}</Text>
                    <Text testID="budget-left" class="text-xs font-medium text-primary-foreground">
                      {left < 0 ? `已超支 ${formatCents(-left)}` : `剩余 ${formatCents(left)}`}
                    </Text>
                  </View>
                  <View class="h-1.5 overflow-hidden rounded-full bg-primary-foreground/25">
                    <View class="h-1.5 rounded-full bg-primary-foreground" style={{ width: `${Math.max(1, Math.min(1, b.ratio) * 100)}%` }} />
                  </View>
                </View>
              );
            }}
          </View>
        )
      }
      <SearchBar app={app} searching={c.searching} toggle={() => c.searching.set(!c.searching())} active={c.active} setFilter={c.setFilter} />
      {() => (c.searching() ? <FilterPanel app={app} setFilter={c.setFilter} /> : null)}
      <FilterSummary c={c} />
      {() =>
        !app.store.loaded() ? (
          <Text class="text-sm text-muted-foreground">加载中…</Text>
        ) : (
          <EntryList app={app} entries={c.shown()} empty={emptyText(c)} emptyHint={c.active() ? undefined : app.cloud.drive.phone ? "请在我的页面同步 Mac 账本" : "点右下角的 + 记一笔"} />
        )
      }
    </View>
  );
}

// ---------- 电脑端 ----------

function DesktopHome(props: { ctx: HomeCtx }) {
  const c = props.ctx;
  const { app } = c;
  const topCats = computed(() => byCategory(c.monthEntries(), "expense").slice(0, 6));
  return (
    <View class="gap-5">
      <View class="flex-row items-center gap-3">
        <MonthSwitcher app={app} />
        <View class="flex-1" />
        <SearchBar app={app} searching={c.searching} toggle={() => c.searching.set(!c.searching())} active={c.active} setFilter={c.setFilter} class="w-96" />
        <Button variant="outline" icon="arrow-left-right" label="转账" onPress={() => app.nav.push({ name: "edit", kind: "transfer" })} />
      </View>

      {() =>
        c.active() ? null : (
          <View class="flex-row gap-4">
            <Card class="flex-1">
              <Stat testID="sum-expense" label="本月支出" value={formatCents(c.summary().expense)} />
            </Card>
            <Card class="flex-1">
              <Stat testID="sum-income" label="本月收入" value={formatCents(c.summary().income)} tone="income" />
            </Card>
            <Card class="flex-1">
              <Stat testID="sum-balance" label="结余" value={formatCents(c.summary().balance)} tone={c.summary().balance < 0 ? "destructive" : "default"} />
            </Card>
            <Card class="flex-1">
              {() => {
                const b = c.totalBudget();
                if (!b) {
                  return (
                    <View class="gap-1">
                      <Text class="text-xs text-muted-foreground">预算剩余</Text>
                      <Button variant="link" size="sm" label="设置月预算" class="self-start" onPress={() => app.open("budget")} />
                    </View>
                  );
                }
                const left = b.budget - b.spent;
                return (
                  <View class="gap-2">
                    <Stat label={`预算剩余 / ${formatCents(b.budget)}`} value={formatCents(left)} tone={left < 0 ? "destructive" : "default"} />
                    <ProgressBar budget ratio={b.ratio} />
                  </View>
                );
              }}
            </Card>
          </View>
        )
      }

      {() => (c.searching() ? <FilterPanel app={app} setFilter={c.setFilter} /> : null)}
      <FilterSummary c={c} />

      <View class="flex-row items-start gap-5">
        <View class="flex-1">
          {() =>
            !app.store.loaded() ? (
              <Text class="text-sm text-muted-foreground">加载中…</Text>
            ) : (
              <EntryList app={app} entries={c.shown()} empty={emptyText(c)} emptyHint={c.active() ? undefined : "点左上角的「记一笔」开始"} />
            )
          }
        </View>
        {() =>
          windowSize().width >= 1280 ? (
        <View class="w-72 gap-5">
          <Card title="本月支出排行" right={<Button variant="link" size="sm" label="统计" onPress={() => app.open("stats")} />}>
            {() =>
              topCats().length === 0 ? (
                <Text class="text-sm text-muted-foreground">本月还没有支出</Text>
              ) : (
                <View class="gap-3">
                  {topCats().map((cat) => (
                    <View class="gap-1.5">
                      <View class="flex-row items-center gap-2">
                        <IconBadge icon={categoryIcon(app.store.categories(), "expense", cat.category)} size="sm" />
                        <Text class="flex-1 text-sm text-foreground">{cat.category}</Text>
                        <Text class="text-sm font-medium tabular-nums text-foreground">{formatCents(cat.cents)}</Text>
                      </View>
                      <ProgressBar ratio={cat.share} />
                    </View>
                  ))}
                </View>
              )
            }
          </Card>
        </View>
          ) : null
        }
      </View>
    </View>
  );
}
