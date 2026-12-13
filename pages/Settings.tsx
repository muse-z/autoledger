import { computed, signal, Text, untracked, View } from "nsh";
import { type AppCtx } from "../context";
import {
  EMPTY_FILTER,
  budgetStatus,
  type Category,
  categoryIcon,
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
import { amountClass, Badge, Button, Card, CATEGORY_ICON_CHOICES, Chip, Empty, Field, IconBadge, IconButton, ListRow, Pressable, ProgressBar, resolveIcon, Segmented, signedAmount, SwitchRow, TextInput } from "../ui";
import { EntryForm } from "./EntryForm";

export function MePage(props: { app: AppCtx }) {
  const { store, mail } = props.app;
  const b = store.book;
  const demoSwitch = (
      <Card flush class="overflow-hidden">
        <SwitchRow
          testID="demo-switch"
          icon="sparkles"
          title="演示数据"
          subtitle="用一本虚构的账本展示，改动不会保存"
          checked={store.demo()}
          onChange={(on) => store.setDemo(on)}
        />
      </Card>
  );
  if (props.app.cloud.drive.phone) {
    const app = props.app;
    return <View class="gap-4">
      <Card flush>
        <ListRow testID="go-sync" icon="cloud" title="iCloud Drive 同步"
          subtitle={app.cloud.drive.linked() ? "从 Mac 读取账本，提交打标请求" : "首次使用请选择「我的账本」文件夹"}
          onPress={() => app.open("sync")} />
        <ListRow testID="go-other" icon="tag" title="待分类订单" subtitle="只显示分类为「其他」的收支"
          onPress={() => { app.filter.set({...EMPTY_FILTER,category:"其他"});app.open("home"); }} />
      </Card>
      {demoSwitch}
      <Text class="text-sm text-muted-foreground">{`共 ${store.entries().length} 笔 · ${app.cloud.drive.pending().length} 笔等待 Mac 确认`}</Text>
    </View>;
  }

  return (
    <View class="gap-4">
      <Card flush class="overflow-hidden">
        <ListRow testID="tab-accounts" icon="wallet" title="账户" right={String(store.accounts().length)} onPress={() => props.app.open("accounts")} />
        <ListRow testID="go-data" icon="file-down" title="导入与备份" subtitle="读取旧版账本.json" onPress={() => props.app.open("data")} />
        <ListRow testID="go-categories" icon="layout-grid" title="分类管理" subtitle="添加、改名、排序、隐藏分类" right={`${b().categories.filter((c) => !c.archived).length} 个`} onPress={() => props.app.open("categories")} />
        <ListRow
          testID="go-budget"
          icon="target"
          title="预算"
          subtitle="每月总预算和分类预算"
          right={b().budget.totalCents ? formatCents(b().budget.totalCents) : "未设置"}
          onPress={() => props.app.open("budget")}
        />
        <ListRow testID="go-recurring" icon="repeat" title="周期账单" subtitle="房租、订阅、工资等自动记账" right={`${b().recurring.filter((r) => r.enabled).length} 个`} onPress={() => props.app.open("recurring")} />
      </Card>
      <Card flush class="overflow-hidden">
        <ListRow
          testID="go-sync"
          icon="cloud"
          title="设备同步"
          subtitle="在你的设备之间同步账本"
          right={props.app.cloud.enabled() ? "已开启" : "未开启"}
          onPress={() => props.app.open("sync")}
        />
        <ListRow
          testID="go-mail"
          icon="mail"
          title="邮件与待确认"
          subtitle="邮箱解析与复核在 Mac 上进行"
          right={mail.pending().length ? <Badge tone="primary" label={`${mail.pending().length} 笔待确认`} /> : undefined}
          onPress={() => props.app.open("mail")}
        />
      </Card>
      {demoSwitch}
      <Text class="text-center text-xs text-muted-foreground">{`autoledger · 共 ${store.entries().length} 笔记录 · ${store.accounts().length} 个账户`}</Text>
    </View>
  );
}

// ---------- 分类管理 ----------

function CategoryEditor(props: { app: AppCtx; category: Category | null; kind: Kind; onDone: () => void }) {
  const { store } = props.app;
  const c = props.category;
  const name = signal(c?.name ?? "");
  const icon = signal<string>(resolveIcon(c?.icon));
  const error = signal("");
  const save = () => {
    const err = store.saveCategory(c?.name ?? null, { name: name(), icon: icon(), kind: props.kind, archived: c?.archived ?? false });
    if (err) return error.set(err);
    props.onDone();
  };
  return (
    <View class="gap-4 border-t border-border bg-muted/40 px-4 py-4 first:border-t-0">
      <Field label="名称" error={error() || undefined}>
        <TextInput testID="cat-name" value={name()} placeholder="分类名" autoFocus onChange={(e) => name.set(e.value)} onSubmit={save} />
      </Field>
      <Field label="图标">
        <View class="flex-row flex-wrap gap-1">
          {CATEGORY_ICON_CHOICES.map((n) => (
            <Pressable testID={`cat-icon-${n}`} accessibilityLabel={n} selected={icon() === n} onPress={() => icon.set(n)} class="rounded-full p-0.5">
              <IconBadge icon={n} size="sm" tone={icon() === n ? (props.kind === "income" ? "income" : "primary") : "neutral"} />
            </Pressable>
          ))}
        </View>
      </Field>
      {() => (error() ? <Text testID="cat-error" class="text-sm text-destructive">{error()}</Text> : null)}
      <View class="flex-row flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" testID="cat-save" label="保存" onPress={save} />
        <Button variant="ghost" size="sm" label="取消" onPress={props.onDone} />
        {c ? (
          <>
            <View class="flex-1" />
            <IconButton icon="arrow-up" size="sm" variant="outline" accessibilityLabel="上移" onPress={() => store.moveCategory(props.kind, c.name, -1)} />
            <IconButton icon="arrow-down" size="sm" variant="outline" accessibilityLabel="下移" onPress={() => store.moveCategory(props.kind, c.name, 1)} />
            <Button
              variant="outline"
              size="sm"
              icon="eye-off"
              testID="cat-archive"
              label={c.archived ? "取消隐藏" : "隐藏"}
              onPress={() => {
                store.saveCategory(c.name, { ...c, archived: !c.archived });
                props.onDone();
              }}
            />
            <Button
              variant="danger"
              size="sm"
              icon="trash-2"
              testID="cat-delete"
              label="删除"
              onPress={() => {
                if (store.deleteCategory(props.kind, c.name)) props.onDone();
                else error.set("这个分类有记录，不能删除，可以隐藏");
              }}
            />
          </>
        ) : null}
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
      <View class="flex-row items-center gap-3">
        <Segmented
          testIDPrefix="cat-kind"
          class="flex-1"
          options={[{ value: "expense", label: "支出分类" }, { value: "income", label: "收入分类" }]}
          value={kind()}
          onChange={(k) => {
            kind.set(k);
            editing.set(null);
          }}
        />
        <Button variant="primary" testID="add-category" icon="plus" label="添加分类" onPress={() => editing.set("+")} />
      </View>
      <Card flush class="overflow-hidden">
        {() => (editing() === "+" ? <CategoryEditor app={props.app} category={null} kind={kind()} onDone={() => editing.set(null)} /> : null)}
        {() =>
          list().map((c) =>
            editing() === c.name ? (
              <CategoryEditor app={props.app} category={c} kind={kind()} onDone={() => editing.set(null)} />
            ) : (
              <ListRow
                testID={`category-${c.name}`}
                icon={c.icon}
                iconTone={c.archived ? "neutral" : kind() === "income" ? "income" : "primary"}
                title={c.name}
                subtitle={c.archived ? "已隐藏" : undefined}
                right={`${counts().get(c.name) ?? 0} 笔`}
                onPress={() => editing.set(c.name)}
              />
            ),
          )
        }
      </Card>
      <Text class="px-1 text-xs text-muted-foreground">改名会同步修改已有记录、预算和周期账单。有记录的分类不能删除，可以隐藏。</Text>
    </View>
  );
}

// ---------- 预算 ----------

function BudgetInput(props: { value: number; onChange: (cents: number) => void; testID: string }) {
  return (
    <TextInput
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
      class="w-28" align="right"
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
              <ProgressBar budget ratio={l.ratio} />
              <Text class="text-xs text-muted-foreground">{`已用 ${formatCents(l.spent)} · ${l.spent > l.budget ? `超支 ${formatCents(l.spent - l.budget)}` : `剩余 ${formatCents(l.budget - l.spent)}`}`}</Text>
            </View>
          ) : null;
        }}
      </Card>
      <Card title="分类预算">
        {/* 列表不随预算变化重建，否则正在输入的框会被替换 */}
        {untracked(() => store.activeCategories("expense")).map((c) => (
          <View class="gap-2 border-t border-border pt-3">
            <View class="flex-row items-center gap-2">
              <IconBadge icon={c.icon} size="sm" />
              <Text class="flex-1 text-sm font-medium text-foreground">{c.name}</Text>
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
                  <ProgressBar budget ratio={l.ratio} />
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
      <View class="flex-row items-center gap-3">
        <Text class="flex-1 px-1 text-sm text-muted-foreground">到了日期会自动记一笔，打开应用时补记错过的。</Text>
        <Button variant="primary" testID="add-recurring" icon="plus" label="添加" onPress={() => nav.push({ name: "recurringEdit" })} />
      </View>
      {() =>
        store.book().recurring.length === 0 ? (
          <Card>
            <Empty icon="repeat" title="还没有周期账单" hint="房租、订阅、工资可以设成每月自动记" />
          </Card>
        ) : (
          <Card flush class="overflow-hidden">
            {store.book().recurring.map((r) => (
              <ListRow
                testID={`recurring-${r.id}`}
                icon={categoryIcon(store.categories(), r.kind, r.category)}
                iconTone={!r.enabled ? "neutral" : r.kind === "income" ? "income" : r.kind === "transfer" ? "neutral" : "primary"}
                title={r.note || (r.kind === "transfer" ? `${store.accountName(r.accountId)} → ${store.accountName(r.toAccountId)}` : r.category)}
                subtitle={`${freqLabel(r.frequency)} · 下次 ${r.nextDate}${r.enabled ? "" : " · 已暂停"}`}
                right={<Text class={amountClass(r.kind, "text-sm")}>{signedAmount(r.kind, r.cents)}</Text>}
                onPress={() => nav.push({ name: "recurringEdit", id: r.id })}
              />
            ))}
          </Card>
        )
      }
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
        <Button variant="danger"
          testID="delete-recurring"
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

