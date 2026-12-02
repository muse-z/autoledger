import { computed, mount, Scroll, signal, Storage, Text, View } from "nsh";
import { Input } from "nsh/base";
import { createMailController, MailPage } from "./MailPage";
import { Card, Chip } from "./ui";
import {
  byCategory,
  CATEGORIES,
  decodeEntries,
  entriesOfMonth,
  type Entry,
  formatCents,
  type Kind,
  monthLabel,
  monthOf,
  newId,
  parseAmount,
  shiftMonth,
  STORAGE_KEY,
  summarize,
  todayString,
} from "./ledger";

const KIND_LABEL: Record<Kind, string> = { expense: "支出", income: "收入" };

function App() {
  const entries = signal<Entry[]>([]);
  const loaded = signal(false);
  const month = signal(monthOf(todayString()));

  // 表单状态
  const kind = signal<Kind>("expense");
  const amount = signal("");
  const category = signal(CATEGORIES.expense[0]);
  const note = signal("");
  const date = signal(todayString());
  const error = signal("");

  Storage.getItem(STORAGE_KEY).then((raw) => {
    entries.set(decodeEntries(raw));
    loaded.set(true);
  });

  const persist = (next: Entry[]) => {
    entries.set(next);
    Storage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => error.set("保存失败：存储空间不足"));
  };

  const monthEntries = computed(() => entriesOfMonth(entries(), month()));
  const summary = computed(() => summarize(monthEntries()));
  const expenseByCat = computed(() => byCategory(monthEntries(), "expense"));

  const switchKind = (k: Kind) => {
    kind.set(k);
    category.set(CATEGORIES[k][0]);
  };

  const add = () => {
    const cents = parseAmount(amount());
    if (cents === null) {
      error.set("请输入大于 0 的金额，最多两位小数");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date().trim())) {
      error.set("日期格式应为 YYYY-MM-DD");
      return;
    }
    const entry: Entry = {
      id: newId(),
      kind: kind(),
      cents,
      category: category(),
      note: note().trim(),
      date: date().trim(),
      createdAt: Date.now(),
    };
    persist([...entries(), entry]);
    month.set(monthOf(entry.date));
    amount.set("");
    note.set("");
    error.set("");
  };

  const remove = (id: string) => persist(entries().filter((e) => e.id !== id));

  const tab = signal<"ledger" | "mail">("ledger");
  const mail = createMailController({
    entries,
    addEntries: (list) => {
      persist([...entries(), ...list]);
      if (list.length) month.set(monthOf(list[list.length - 1].date));
    },
  });

  return (
    <View class="flex-1 bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      {/* 顶部：月份切换 */}
      <View class="flex-row items-center justify-between border-b border-border px-4 py-3">
        <View role="button" accessibilityLabel="上个月" onPress={() => month.update((m) => shiftMonth(m, -1))} class="rounded-md px-3 py-1 active:bg-accent">
          <Text class="text-xl text-foreground">‹</Text>
        </View>
        <Text class="text-lg font-semibold text-foreground">{() => `记账本 · ${monthLabel(month())}`}</Text>
        <View role="button" accessibilityLabel="下个月" onPress={() => month.update((m) => shiftMonth(m, 1))} class="rounded-md px-3 py-1 active:bg-accent">
          <Text class="text-xl text-foreground">›</Text>
        </View>
      </View>

      {/* 页面切换 */}
      <View class="flex-row gap-2 border-b border-border px-4 py-2">
        <Chip testID="tab-ledger" label="账本" selected={tab() === "ledger"} onPress={() => tab.set("ledger")} />
        <Chip
          testID="tab-mail"
          label={mail.pending().length ? `邮件导入（${mail.pending().length}）` : "邮件导入"}
          selected={tab() === "mail"}
          onPress={() => tab.set("mail")}
        />
      </View>

      <Scroll class="flex-1" contentClass="gap-4 p-4">
        {() => (tab() === "mail" ? <MailPage mail={mail} /> : null)}
        {() => (tab() === "ledger" ? (
        <>
        {/* 月度汇总 */}
        <Card>
          <View class="flex-row justify-between">
            <View class="gap-1">
              <Text class="text-xs text-muted-foreground">本月支出</Text>
              <Text testID="sum-expense" class="text-xl font-semibold text-destructive">{() => formatCents(summary().expense)}</Text>
            </View>
            <View class="items-center gap-1">
              <Text class="text-xs text-muted-foreground">本月收入</Text>
              <Text testID="sum-income" class="text-xl font-semibold text-chart-2">{() => formatCents(summary().income)}</Text>
            </View>
            <View class="items-end gap-1">
              <Text class="text-xs text-muted-foreground">结余</Text>
              <Text testID="sum-balance" class="text-xl font-semibold text-foreground">{() => formatCents(summary().balance)}</Text>
            </View>
          </View>
        </Card>

        {/* 记一笔 */}
        <Card title="记一笔">
          <View class="flex-row gap-2">
            {(["expense", "income"] as Kind[]).map((k) => (
              <Chip testID={`kind-${k}`} label={KIND_LABEL[k]} selected={kind() === k} onPress={() => switchKind(k)} />
            ))}
          </View>
          <Input
            testID="amount"
            placeholder="金额，例如 25.80"
            keyboardType="decimal-pad"
            value={amount()}
            onChange={(e: { value: string }) => amount.set(e.value)}
            onSubmit={add}
            class="rounded-md border border-input bg-background px-3 py-2 text-lg text-foreground"
          />
          <View class="flex-row flex-wrap gap-2">
            {() =>
              CATEGORIES[kind()].map((c) => (
                <Chip testID={`cat-${c}`} label={c} selected={category() === c} onPress={() => category.set(c)} />
              ))
            }
          </View>
          <View class="flex-row gap-2">
            <Input
              testID="date"
              placeholder="YYYY-MM-DD"
              value={date()}
              onChange={(e: { value: string }) => date.set(e.value)}
              class="w-32 rounded-md border border-input bg-background px-3 py-2 text-foreground"
            />
            <Input
              testID="note"
              placeholder="备注（可选）"
              value={note()}
              onChange={(e: { value: string }) => note.set(e.value)}
              onSubmit={add}
              class="flex-1 rounded-md border border-input bg-background px-3 py-2 text-foreground"
            />
          </View>
          {() => (error() ? <Text class="text-sm text-destructive">{error()}</Text> : null)}
          <View role="button" testID="add" onPress={add} class="items-center rounded-(--radius) bg-primary py-3 active:bg-primary/90">
            <Text class="text-base font-medium text-primary-foreground">保存</Text>
          </View>
        </Card>

        {/* 支出构成 */}
        {() =>
          expenseByCat().length ? (
            <Card title="支出构成">
              {expenseByCat().map((c) => (
                <View class="gap-1">
                  <View class="flex-row justify-between">
                    <Text class="text-sm text-foreground">{c.category}</Text>
                    <Text class="text-sm text-muted-foreground">
                      {`${formatCents(c.cents)} · ${Math.round(c.share * 100)}%`}
                    </Text>
                  </View>
                  <View class="h-2 overflow-hidden rounded-full bg-muted">
                    <View class="h-2 rounded-full bg-chart-1" style={{ width: `${Math.max(2, c.share * 100)}%` }} />
                  </View>
                </View>
              ))}
            </Card>
          ) : null
        }

        {/* 明细 */}
        <Card title="明细">
          {() =>
            !loaded() ? (
              <Text class="text-sm text-muted-foreground">加载中…</Text>
            ) : monthEntries().length === 0 ? (
              <Text class="text-sm text-muted-foreground">这个月还没有记录</Text>
            ) : (
              monthEntries().map((e) => (
                <View class="flex-row items-center gap-3 border-t border-border pt-3">
                  <View class="flex-1 gap-0.5">
                    <Text class="text-base text-foreground">{e.note ? `${e.category} · ${e.note}` : e.category}</Text>
                    <Text class="text-xs text-muted-foreground">{e.source ? `${e.date} · 来自邮件` : e.date}</Text>
                  </View>
                  <Text class={e.kind === "income" ? "text-base font-semibold text-chart-2" : "text-base font-semibold text-foreground"}>
                    {`${e.kind === "income" ? "+" : "-"}${formatCents(e.cents)}`}
                  </Text>
                  <View
                    role="button"
                    accessibilityLabel={`删除 ${e.category} ${formatCents(e.cents)}`}
                    onPress={() => remove(e.id)}
                    class="rounded-md px-2 py-1 active:bg-destructive/10"
                  >
                    <Text class="text-sm text-destructive">删除</Text>
                  </View>
                </View>
              ))
            )
          }
        </Card>
        </>
        ) : null)}
      </Scroll>
    </View>
  );
}

mount(App);
