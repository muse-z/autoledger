import { computed, signal, Text, token, View } from "nsh";
import { Bar, Pie, Plot, PlotAxis } from "nsh/base/plot";
import { type AppCtx } from "../context";
import { byCategory, categoryIcon, dailyExpense, EMPTY_FILTER, formatCents, type Kind, monthOf, monthlyTrend, shiftMonth, summarize } from "../ledger";
import { Card, CHART_TOKENS, Empty, Icon, IconBadge, IconButton, Pressable, Segmented, Stat } from "../ui";

type Period = "month" | "year";

export function StatsPage(props: { app: AppCtx }) {
  const { store, month, filter, tab } = props.app;
  const period = signal<Period>("month");
  const kind = signal<Kind>("expense");
  const year = computed(() => month().slice(0, 4));

  const periodEntries = computed(() =>
    store.entries().filter((e) => (period() === "month" ? monthOf(e.date) === month() : e.date.startsWith(year()))),
  );
  const summary = computed(() => summarize(periodEntries()));
  const cats = computed(() => byCategory(periodEntries(), kind()));
  const total = computed(() => (kind() === "expense" ? summary().expense : summary().income));
  const days = computed(() => {
    if (period() === "year") {
      const y = Number(year());
      return (Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / 86400000;
    }
    return dailyExpense([], month()).length;
  });
  const trend = computed(() =>
    period() === "month" ? monthlyTrend(store.entries(), month(), 6) : monthlyTrend(store.entries(), `${year()}-12`, 12),
  );

  const shift = (d: number) => month.update((m) => shiftMonth(m, period() === "month" ? d : d * 12));
  const drill = (category: string) => {
    filter.set({ ...EMPTY_FILTER, kind: kind(), category });
    tab.set("home");
  };

  const chartColors = () => CHART_TOKENS.map((t) => token(t));
  const desktop = props.app.desktop;

  const controls = (
    <View class={desktop ? "flex-row items-center gap-3" : "gap-3"}>
      <Segmented testIDPrefix="period" options={[{ value: "month", label: "月" }, { value: "year", label: "年" }]} value={period()} onChange={(v) => period.set(v)} class={desktop ? "w-32" : ""} />
      <View class={`flex-row items-center gap-1 ${desktop ? "" : "justify-between"}`}>
        <IconButton icon="chevron-left" size="sm" accessibilityLabel="上一期" onPress={() => shift(-1)} />
        <Text testID="stats-period" class="min-w-24 text-center text-base font-semibold tabular-nums text-foreground">
          {period() === "month" ? `${Number(month().slice(0, 4))}年${Number(month().slice(5))}月` : `${year()}年`}
        </Text>
        <IconButton icon="chevron-right" size="sm" accessibilityLabel="下一期" onPress={() => shift(1)} />
      </View>
      {desktop ? <View class="flex-1" /> : null}
      <Segmented testIDPrefix="stats-kind" options={[{ value: "expense", label: "支出" }, { value: "income", label: "收入" }]} value={kind()} onChange={(v) => kind.set(v)} class={desktop ? "w-40" : ""} />
    </View>
  );

  const kpis = (
    <Card>
      <View class="flex-row justify-between">
        <Stat testID="stats-total" label={kind() === "expense" ? "总支出" : "总收入"} value={formatCents(total())} tone={kind() === "income" ? "income" : "default"} />
        <Stat label="笔数" value={String(cats().reduce((n, c) => n + c.count, 0))} align="center" />
        <Stat label="日均" value={formatCents(Math.round(total() / Math.max(1, days())))} align="end" />
      </View>
      <Text class="text-xs text-muted-foreground">{`结余 ${formatCents(summary().balance)}（收入 ${formatCents(summary().income)} + 退款 ${formatCents(summary().refund)} − 支出 ${formatCents(summary().expense)}）`}</Text>
    </Card>
  );

  const pie = () => (
    <View class="items-center py-2">
      <Plot
        data={cats()}
        class="h-52 w-52"
        colorScale={{ type: "ordinal", domain: cats().map((c) => c.category), range: chartColors() }}
        accessibilityLabel={`${kind() === "expense" ? "支出" : "收入"}分类占比`}
      >
        <Pie value="cents" color="category" innerRadius="62%" padAngle={0.02} cornerRadius={4} hoverLift={6} />
      </Plot>
    </View>
  );

  const ranking = () => (
    <View>
      {cats().map((c, i) => (
        <Pressable testID={`stats-cat-${c.category}`} accessibilityLabel={`${c.category} ${formatCents(c.cents)}`} onPress={() => drill(c.category)} class="flex-row items-center gap-3 rounded-(--radius-inner) px-2 py-2">
          <View class="size-2 rounded-full" style={{ backgroundColor: chartColors()[i % CHART_TOKENS.length] }} />
          <IconBadge size="sm" icon={categoryIcon(store.categories(), kind(), c.category)} tone={kind() === "income" ? "income" : "primary"} />
          <View class="min-w-0 flex-1 gap-0.5">
            <Text class="text-sm text-foreground line-clamp-1">{c.category}</Text>
            <Text class="text-xs tabular-nums text-muted-foreground">{`${Math.round(c.share * 1000) / 10}% · ${c.count} 笔`}</Text>
          </View>
          <Text class="text-sm font-medium tabular-nums text-foreground">{formatCents(c.cents)}</Text>
          <Icon name="chevron-right" size="xs" tone="muted-foreground" />
        </Pressable>
      ))}
    </View>
  );

  const composition = (
    <Card title={kind() === "expense" ? "支出构成" : "收入构成"} class="flex-1">
      {() =>
        cats().length === 0 ? (
          <Empty icon="chart-pie" title="这段时间没有记录" />
        ) : desktop ? (
          <View class="flex-row items-center gap-4">
            {pie()}
            <View class="flex-1">{ranking()}</View>
          </View>
        ) : (
          <>
            {pie()}
            {ranking()}
          </>
        )
      }
    </Card>
  );

  const trendCard = (
    <Card title={period() === "month" ? "近 6 个月趋势" : "各月趋势"} class="flex-1">
      <Plot data={trend()} xScale={{ type: "band", paddingInner: 0.35 }} class="mb-6 h-44 w-full" accessibilityLabel="每月收支趋势">
        <Bar value={kind()} cornerRadii={{ topLeft: 4, topRight: 4 }} class={kind() === "expense" ? "fill-primary" : "fill-income"} />
        <PlotAxis placement="bottom" format={(i) => `${Number(trend()[i]?.month.slice(5) ?? 0)}月`} labelClass="text-xs text-muted-foreground pt-1" />
      </Plot>
      <View class="flex-row justify-between">
        {trend().slice(-3).map((t) => (
          <View class="gap-0.5">
            <Text class="text-xs text-muted-foreground">{`${Number(t.month.slice(5))}月`}</Text>
            <Text class="text-sm font-medium tabular-nums text-foreground">{formatCents(kind() === "expense" ? t.expense : t.income)}</Text>
          </View>
        ))}
      </View>
    </Card>
  );

  /** 每日支出只在电脑端显示。 */
  const daily = () =>
    desktop && period() === "month" && kind() === "expense" ? (
      <Card title="每日支出" class="flex-1">
        <Plot data={dailyExpense(store.entries(), month()).map((cents, i) => ({ day: i + 1, cents }))} xScale={{ type: "band", paddingInner: 0.25 }} class="mb-6 h-44 w-full" accessibilityLabel="每日支出">
          <Bar value="cents" class="fill-primary" cornerRadii={{ topLeft: 3, topRight: 3 }} />
          <PlotAxis placement="bottom" tickValues={[0, 9, 19, 29].filter((d) => d < days())} format={(i) => `${i + 1}日`} labelClass="text-xs text-muted-foreground pt-1" />
        </Plot>
      </Card>
    ) : null;

  return desktop ? (
    <View class="gap-5">
      {controls}
      {kpis}
      {composition}
      <View class="flex-row gap-5">
        {trendCard}
        {daily}
      </View>
    </View>
  ) : (
    <View class="gap-4">
      {controls}
      {kpis}
      {composition}
      {trendCard}
    </View>
  );
}
