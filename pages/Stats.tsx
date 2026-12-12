import process from "process";
import { computed, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Bar, Pie, Plot, PlotAxis } from "nsh/base/plot";
import { type AppCtx } from "../context";
import { byCategory, categoryIcon, dailyExpense, EMPTY_FILTER, formatCents, type Kind, monthOf, monthlyTrend, shiftMonth, summarize } from "../ledger";
import { Card, CHART_COLORS, Segmented } from "../ui";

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
    if (process.platform === "ios") props.app.nav.push({name:"details"});
    else tab.set("home");
  };

  return (
    <View class="gap-4">
      <Segmented testIDPrefix="period" options={[{ value: "month", label: "月" }, { value: "year", label: "年" }]} value={period()} onChange={(v) => period.set(v)} />
      <View class="flex-row items-center justify-between">
        <Button accessibilityLabel="上一期" onPress={() => shift(-1)} class="rounded-md px-3 py-1 active:bg-accent">
          <Text class="text-xl text-foreground">‹</Text>
        </Button>
        <Text testID="stats-period" class="text-lg font-semibold text-foreground">
          {period() === "month" ? `${Number(month().slice(0, 4))}年${Number(month().slice(5))}月` : `${year()}年`}
        </Text>
        <Button accessibilityLabel="下一期" onPress={() => shift(1)} class="rounded-md px-3 py-1 active:bg-accent">
          <Text class="text-xl text-foreground">›</Text>
        </Button>
      </View>
      <Segmented testIDPrefix="stats-kind" options={[{ value: "expense", label: "支出" }, { value: "income", label: "收入" }]} value={kind()} onChange={(v) => kind.set(v)} />

      <Card>
        <View class="flex-row justify-between">
          <View class="gap-1">
            <Text class="text-xs text-muted-foreground">{kind() === "expense" ? "总支出" : "总收入"}</Text>
            <Text testID="stats-total" class="text-2xl font-semibold text-foreground">{formatCents(total())}</Text>
          </View>
          <View class="items-center gap-1">
            <Text class="text-xs text-muted-foreground">笔数</Text>
            <Text class="text-2xl font-semibold text-foreground">{String(cats().reduce((n, c) => n + c.count, 0))}</Text>
          </View>
          <View class="items-end gap-1">
            <Text class="text-xs text-muted-foreground">日均</Text>
            <Text class="text-2xl font-semibold text-foreground">{formatCents(Math.round(total() / Math.max(1, days())))}</Text>
          </View>
        </View>
        <Text class="text-xs text-muted-foreground">{`结余 ${formatCents(summary().balance)}（收入 ${formatCents(summary().income)} − 支出 ${formatCents(summary().expense)}）`}</Text>
      </Card>

      <Card title={kind() === "expense" ? "支出构成" : "收入构成"}>
        {() =>
          cats().length === 0 ? (
            <Text class="text-sm text-muted-foreground">这段时间没有记录</Text>
          ) : (
            <>
              <View class="items-center">
                <Plot
                  data={cats()}
                  class="h-52 w-52"
                  colorScale={{ type: "ordinal", domain: cats().map((c) => c.category), range: CHART_COLORS }}
                  accessibilityLabel={`${kind() === "expense" ? "支出" : "收入"}分类占比`}
                >
                  <Pie value="cents" color="category" innerRadius="58%" padAngle={0.015} cornerRadius={3} hoverLift={6} />
                </Plot>
              </View>
              {cats().map((c, i) => (
                <Button testID={`stats-cat-${c.category}`} onPress={() => drill(c.category)} class="gap-1 active:opacity-70">
                  <View class="flex-row items-center gap-2">
                    <View class="size-2.5 rounded-full" style={{ backgroundColor: CHART_COLORS[i % CHART_COLORS.length] }} />
                    <Text class="text-base">{categoryIcon(store.categories(), kind(), c.category)}</Text>
                    <Text class="flex-1 text-sm text-foreground">{`${c.category}  ${Math.round(c.share * 1000) / 10}%`}</Text>
                    <Text class="text-sm text-muted-foreground">{`${c.count} 笔`}</Text>
                    <Text class="w-24 text-right text-sm font-medium text-foreground">{formatCents(c.cents)}</Text>
                    <Text class="text-muted-foreground">›</Text>
                  </View>
                </Button>
              ))}
            </>
          )
        }
      </Card>

      <Card title={period() === "month" ? "近 6 个月趋势" : "各月趋势"}>
        <Plot data={trend()} xScale={{ type: "band", paddingInner: 0.3 }} class="mb-6 h-44 w-full" accessibilityLabel="每月收支趋势">
          <Bar value={kind()} cornerRadii={{ topLeft: 3, topRight: 3 }} class={kind() === "expense" ? "fill-blue-600" : "fill-emerald-600"} />
          <PlotAxis placement="bottom" format={(i) => `${Number(trend()[i]?.month.slice(5) ?? 0)}月`} labelClass="text-[10px] text-muted-foreground pt-1" />
        </Plot>
        <View class="flex-row flex-wrap justify-between gap-y-1">
          {trend().slice(-3).map((t) => (
            <Text class="text-xs text-muted-foreground">{`${Number(t.month.slice(5))}月 ${formatCents(kind() === "expense" ? t.expense : t.income)}`}</Text>
          ))}
        </View>
      </Card>

      {() =>
        period() === "month" && kind() === "expense" ? (
          <Card title="每日支出">
            <Plot data={dailyExpense(store.entries(), month()).map((cents, i) => ({ day: i + 1, cents }))} xScale={{ type: "band", paddingInner: 0.2 }} class="mb-6 h-32 w-full" accessibilityLabel="每日支出">
              <Bar value="cents" class="fill-blue-600" cornerRadii={{ topLeft: 2, topRight: 2 }} />
              <PlotAxis placement="bottom" tickValues={[0, 9, 19, 29].filter((d) => d < days())} format={(i) => `${i + 1}日`} labelClass="text-[10px] text-muted-foreground pt-1" />
            </Plot>
          </Card>
        ) : null
      }
    </View>
  );
}
