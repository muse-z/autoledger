import { computed, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { type AppCtx } from "../context";
import {
  budgetStatus,
  type Category,
  centsToInput,
  entriesOfMonth,
  formatCents,
  FREQUENCIES,
  type Frequency,
  type Kind,
  monthLabel,
  newId,
  parseAmount,
  type Recurring,
  todayString,
} from "../ledger";
import { amountClass, Card, Chip, Field, inputClass, LinkButton, ListRow, PrimaryButton, ProgressBar, SecondaryButton, Segmented, signedAmount } from "../ui";
import { EntryForm } from "./EntryForm";

export function MePage(props: { app: AppCtx }) {
  const { store, nav, mail } = props.app;
  const b = store.book;
  return (
    <View class="gap-4">
      <Card>
        <ListRow testID="go-categories" icon="🗂️" title="分类管理" subtitle="添加、改名、排序、隐藏分类" right={`${b().categories.filter((c) => !c.archived).length} 个`} onPress={() => nav.push({ name: "categories" })} />
        <ListRow
          testID="go-budget"
          icon="🎯"
          title="预算"
          subtitle="每月总预算和分类预算"
          right={b().budget.totalCents ? formatCents(b().budget.totalCents) : "未设置"}
          onPress={() => nav.push({ name: "budget" })}
        />
        <ListRow testID="go-recurring" icon="🔁" title="周期账单" subtitle="房租、订阅、工资等自动记账" right={`${b().recurring.filter((r) => r.enabled).length} 个`} onPress={() => nav.push({ name: "recurring" })} />
      </Card>
      <Card>
        <ListRow testID="go-mail" icon="📧" title="邮件导入" subtitle="从邮箱自动识别账单" right={mail.pending().length ? `${mail.pending().length} 笔待确认` : ""} onPress={() => nav.push({ name: "mail" })} />
        <ListRow testID="go-data" icon="💾" title="导入 / 导出" subtitle="CSV、备份与恢复" onPress={() => nav.push({ name: "data" })} />
      </Card>
      <Text class="text-center text-xs text-muted-foreground">{`autoledger · 共 ${store.entries().length} 笔记录 · ${store.accounts().length} 个账户`}</Text>
    </View>
  );
}

// ---------- 分类管理 ----------

function CategoryEditor(props: { app: AppCtx; category: Category | null; kind: Kind; onDone: () => void }) {
  const { store } = props.app;
  const c = props.category;
  const name = signal(c?.name ?? "");
  const icon = signal(c?.icon ?? "📦");
  const error = signal("");
  const save = () => {
    const err = store.saveCategory(c?.name ?? null, { name: name(), icon: icon(), kind: props.kind, archived: c?.archived ?? false });
    if (err) return error.set(err);
    props.onDone();
  };
  return (
    <View class="gap-2 rounded-lg bg-muted/40 p-3">
      <View class="flex-row gap-2">
        <Input testID="cat-icon" value={icon()} maxLength={2} onChange={(e: { value: string }) => icon.set(e.value)} class={`w-14 text-center ${inputClass}`} />
        <Input testID="cat-name" value={name()} placeholder="分类名" onChange={(e: { value: string }) => name.set(e.value)} onSubmit={save} class={`flex-1 ${inputClass}`} />
      </View>
      {() => (error() ? <Text testID="cat-error" class="text-sm text-destructive">{error()}</Text> : null)}
      <View class="flex-row flex-wrap gap-2">
        <SecondaryButton testID="cat-save" label="保存" onPress={save} />
        {c ? (
          <>
            <SecondaryButton label="上移" onPress={() => store.moveCategory(props.kind, c.name, -1)} />
            <SecondaryButton label="下移" onPress={() => store.moveCategory(props.kind, c.name, 1)} />
            <SecondaryButton
              testID="cat-archive"
              label={c.archived ? "取消隐藏" : "隐藏"}
              onPress={() => {
                store.saveCategory(c.name, { ...c, archived: !c.archived });
                props.onDone();
              }}
            />
            <SecondaryButton
              testID="cat-delete"
              danger
              label="删除"
              onPress={() => {
                if (store.deleteCategory(props.kind, c.name)) props.onDone();
                else error.set("这个分类有记录，不能删除，可以隐藏");
              }}
            />
          </>
        ) : null}
        <SecondaryButton label="取消" onPress={props.onDone} />
      </View>
    </View>
  );
}

export function CategoriesPage(props: { app: AppCtx }) {
  const { store } = props.app;
  const kind = signal<Kind>("expense");
  /** 正在编辑的分类名；"+" 表示新建。 */
  const editing = signal<string | null>(null);
  const list = computed(() => store.categories().filter((c) => c.kind === kind()));
  const counts = computed(() => {
    const m = new Map<string, number>();
    for (const e of store.entries()) if (e.kind === kind()) m.set(e.category, (m.get(e.category) ?? 0) + 1);
    return m;
  });
  return (
    <View class="gap-4">
      <Segmented
        testIDPrefix="cat-kind"
        options={[{ value: "expense", label: "支出分类" }, { value: "income", label: "收入分类" }]}
        value={kind()}
        onChange={(k) => {
          kind.set(k);
          editing.set(null);
        }}
      />
      <Card>
        {() =>
          list().map((c) =>
            editing() === c.name ? (
              <CategoryEditor app={props.app} category={c} kind={kind()} onDone={() => editing.set(null)} />
            ) : (
              <ListRow
                testID={`category-${c.name}`}
                icon={c.icon}
                title={c.archived ? `${c.name}（已隐藏）` : c.name}
                right={`${counts().get(c.name) ?? 0} 笔`}
                onPress={() => editing.set(c.name)}
              />
            ),
          )
        }
        {() =>
          editing() === "+" ? (
            <CategoryEditor app={props.app} category={null} kind={kind()} onDone={() => editing.set(null)} />
          ) : (
            <SecondaryButton testID="add-category" label="＋ 添加分类" onPress={() => editing.set("+")} />
          )
        }
      </Card>
      <Text class="text-xs text-muted-foreground">改名会同步修改已有记录、预算和周期账单。有记录的分类不能删除，可以隐藏。</Text>
    </View>
  );
}

// ---------- 预算 ----------

function BudgetInput(props: { value: number; onChange: (cents: number) => void; testID: string }) {
  return (
    <Input
      testID={props.testID}
      keyboardType="decimal-pad"
      placeholder="不设"
      defaultValue={props.value ? centsToInput(props.value) : ""}
      onChange={(e: { value: string }) => {
        const t = e.value.replace(/,/g, "").trim();
        if (t === "") return props.onChange(0);
        const c = parseAmount(t);
        if (c !== null) props.onChange(c);
      }}
      class={`w-28 text-right ${inputClass}`}
    />
  );
}

export function BudgetPage(props: { app: AppCtx }) {
  const { store, month } = props.app;
  const budget = () => store.book().budget;
  const lines = computed(() => budgetStatus(budget(), entriesOfMonth(store.entries(), month())));
  const lineOf = (cat: string | null) => lines().find((l) => l.category === cat);
  return (
    <View class="gap-4">
      <Text class="text-sm text-muted-foreground">{`${monthLabel(month())}的使用情况，预算每月自动生效。`}</Text>
      <Card title="每月总预算">
        <View class="flex-row items-center justify-between">
          <Text class="text-sm text-foreground">总额</Text>
          <BudgetInput testID="budget-total" value={budget().totalCents} onChange={(c) => store.setBudget({ ...budget(), totalCents: c })} />
        </View>
        {() => {
          const l = lineOf(null);
          return l ? (
            <View class="gap-1">
              <ProgressBar ratio={l.ratio} />
              <Text class="text-xs text-muted-foreground">{`已用 ${formatCents(l.spent)} · ${l.spent > l.budget ? `超支 ${formatCents(l.spent - l.budget)}` : `剩余 ${formatCents(l.budget - l.spent)}`}`}</Text>
            </View>
          ) : null;
        }}
      </Card>
      <Card title="分类预算">
        {/* 列表不随预算变化重建，否则正在输入的框会被替换 */}
        {untracked(() => store.activeCategories("expense")).map((c) => (
          <View class="gap-1 border-t border-border pt-2">
            <View class="flex-row items-center gap-2">
              <Text class="text-lg">{c.icon}</Text>
              <Text class="flex-1 text-sm text-foreground">{c.name}</Text>
              <BudgetInput
                testID={`budget-${c.name}`}
                value={untracked(() => budget().categories[c.name] ?? 0)}
                onChange={(cents) => {
                  const cats = { ...budget().categories };
                  if (cents > 0) cats[c.name] = cents;
                  else delete cats[c.name];
                  store.setBudget({ ...budget(), categories: cats });
                }}
              />
            </View>
            {() => {
              const l = lineOf(c.name);
              return l ? (
                <View class="gap-1">
                  <ProgressBar ratio={l.ratio} />
                  <Text class={l.ratio > 1 ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{`已用 ${formatCents(l.spent)} / ${formatCents(l.budget)}`}</Text>
                </View>
              ) : null;
            }}
          </View>
        ))}
      </Card>
    </View>
  );
}

// ---------- 周期账单 ----------

const freqLabel = (f: Frequency) => FREQUENCIES.find((x) => x.value === f)?.label ?? f;

export function RecurringPage(props: { app: AppCtx }) {
  const { store, nav } = props.app;
  return (
    <View class="gap-4">
      <Text class="text-sm text-muted-foreground">到了日期会自动记一笔（打开应用时补记错过的）。</Text>
      <Card>
        {() =>
          store.book().recurring.length === 0 ? (
            <Text class="text-sm text-muted-foreground">还没有周期账单</Text>
          ) : (
            store.book().recurring.map((r) => (
              <ListRow
                testID={`recurring-${r.id}`}
                icon={r.kind === "transfer" ? "🔁" : store.categories().find((c) => c.kind === r.kind && c.name === r.category)?.icon ?? "📦"}
                title={r.note || (r.kind === "transfer" ? `${store.accountName(r.accountId)} → ${store.accountName(r.toAccountId)}` : r.category)}
                subtitle={`${freqLabel(r.frequency)} · 下次 ${r.nextDate}${r.enabled ? "" : " · 已暂停"}`}
                right={<Text class={amountClass(r.kind, "text-sm")}>{signedAmount(r.kind, r.cents)}</Text>}
                onPress={() => nav.push({ name: "recurringEdit", id: r.id })}
              />
            ))
          )
        }
        <SecondaryButton testID="add-recurring" label="＋ 添加周期账单" onPress={() => nav.push({ name: "recurringEdit" })} />
      </Card>
    </View>
  );
}

export function RecurringEditPage(props: { app: AppCtx; id?: string }) {
  const { store, nav } = props.app;
  const existing = props.id ? store.book().recurring.find((r) => r.id === props.id) : undefined;
  const frequency = signal<Frequency>(existing?.frequency ?? "monthly");
  const enabled = signal(existing?.enabled ?? true);
  const extra = (
    <>
      <Field label="频率">
        <View class="flex-row flex-wrap gap-2">
          {FREQUENCIES.map((f) => (
            <Chip testID={`freq-${f.value}`} label={f.label} selected={frequency() === f.value} onPress={() => frequency.set(f.value)} />
          ))}
        </View>
      </Field>
      <Chip testID="recurring-enabled" label={enabled() ? "启用中" : "已暂停"} selected={enabled()} onPress={() => enabled.set(!enabled())} />
    </>
  );
  return (
    <View class="gap-4">
      <EntryForm
        app={props.app}
        initial={existing ? { ...existing, date: existing.nextDate, tags: [] } : { date: todayString() }}
        dateLabel="下次记账日期（今天或更早会立即补记）"
        extra={extra}
        onSubmit={(v) => {
          const r: Recurring = {
            id: existing?.id ?? newId(),
            kind: v.kind,
            cents: v.cents,
            category: v.category,
            note: v.note,
            accountId: v.accountId,
            toAccountId: v.toAccountId,
            frequency: frequency(),
            nextDate: v.date,
            enabled: enabled(),
          };
          store.upsertRecurring(r);
          nav.pop();
          return null;
        }}
      />
      {existing ? (
        <SecondaryButton
          testID="delete-recurring"
          danger
          label="删除周期账单（已记的记录保留）"
          onPress={() => {
            store.deleteRecurring(existing.id);
            nav.pop();
          }}
        />
      ) : null}
    </View>
  );
}

