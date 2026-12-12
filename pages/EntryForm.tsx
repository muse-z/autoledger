import { computed, type JSX, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { type AppCtx } from "../context";
import { addDays, centsToInput, DEFAULT_ACCOUNT_ID, type Entry, isDate, type Kind, parseAmount, parseTags, todayString, type TxKind } from "../ledger";
import { Card, Chip, Field, inputClass, PrimaryButton, Segmented } from "../ui";

export interface FormValues {
  kind: TxKind;
  cents: number;
  category: string;
  accountId: string;
  toAccountId?: string;
  date: string;
  note: string;
  tags: string[];
}

const KINDS: { value: TxKind; label: string }[] = [
  { value: "expense", label: "支出" },
  { value: "income", label: "收入" },
  { value: "transfer", label: "转账" },
];

/** 记账表单：类型、金额、分类、账户、日期、备注、标签。 */
export function EntryForm(props: {
  app: AppCtx;
  initial: Partial<Entry>;
  dateLabel?: string;
  submitLabel?: string;
  extra?: JSX.Element;
  onSubmit: (v: FormValues) => string | null;
  /** 保存后清空表单继续记（只对新增有意义）。 */
  onSubmitAgain?: (v: FormValues) => string | null;
}) {
  const { store } = props.app;
  const init = props.initial;
  const kind = signal<TxKind>(init.kind ?? "expense");
  const amount = signal(init.cents ? centsToInput(init.cents) : "");
  const firstCategory = (k: Kind) => store.activeCategories(k)[0]?.name ?? "其他";
  const category = signal(init.category || firstCategory(init.kind === "income" ? "income" : "expense"));
  const activeAccounts = store.activeAccounts();
  const accountId = signal(init.source && !init.accountId ? "" : init.accountId && store.accounts().some((a) => a.id === init.accountId) ? init.accountId : DEFAULT_ACCOUNT_ID);
  const toAccountId = signal(init.toAccountId ?? activeAccounts.find((a) => a.id !== accountId())?.id ?? DEFAULT_ACCOUNT_ID);
  const date = signal(init.date ?? todayString());
  const note = signal(init.note ?? "");
  const tags = signal((init.tags ?? []).map((t) => `#${t}`).join(" "));
  const error = signal("");

  const cats = computed(() => (kind() === "transfer" ? [] : store.activeCategories(kind() as Kind)));
  const setKind = (k: TxKind) => {
    kind.set(k);
    if (k !== "transfer" && !store.activeCategories(k).some((c) => c.name === category())) category.set(firstCategory(k));
    if (k === "transfer" && toAccountId() === accountId()) {
      toAccountId.set(store.activeAccounts().find((a) => a.id !== accountId())?.id ?? toAccountId());
    }
  };

  const collect = (): FormValues | null => {
    const cents = parseAmount(amount().replace(/,/g, ""));
    if (cents === null) {
      error.set("请输入大于 0 的金额，最多两位小数");
      return null;
    }
    if (!isDate(date().trim())) {
      error.set("日期格式应为 YYYY-MM-DD");
      return null;
    }
    if (!accountId()) {
      error.set("请选择交易账户");
      return null;
    }
    if (kind() === "transfer" && toAccountId() === accountId()) {
      error.set("转出和转入不能是同一个账户");
      return null;
    }
    return {
      kind: kind(),
      cents,
      category: kind() === "transfer" ? "" : category(),
      accountId: accountId(),
      toAccountId: kind() === "transfer" ? toAccountId() : undefined,
      date: date().trim(),
      note: note().trim(),
      tags: parseTags(tags()),
    };
  };
  const submit = (fn: (v: FormValues) => string | null, reset: boolean) => {
    const v = collect();
    if (!v) return;
    const err = fn(v);
    if (err) return error.set(err);
    error.set("");
    if (reset) {
      amount.set("");
      note.set("");
      tags.set("");
    }
  };

  const accountChips = (selected: () => string, set: (id: string) => void, prefix: string) => (
    <View class="flex-row flex-wrap gap-2">
      {store.activeAccounts().map((a) => (
        <Chip testID={`${prefix}-${a.id}`} label={a.name} selected={selected() === a.id} onPress={() => set(a.id)} />
      ))}
    </View>
  );

  return (
    <View class="gap-4">
      <Card>
        <Segmented testIDPrefix="kind" options={KINDS} value={kind()} onChange={setKind} />
        <Input
          testID="amount"
          placeholder="0.00"
          keyboardType="decimal-pad"
          autoFocus={!init.cents}
          value={amount()}
          onChange={(e: { value: string }) => amount.set(e.value)}
          onSubmit={() => submit(props.onSubmit, false)}
          class="rounded-md border border-input bg-background px-3 py-3 text-3xl font-semibold text-foreground"
        />
        {() =>
          kind() === "transfer" ? (
            <>
              <Field label="从账户">{accountChips(accountId, (id) => accountId.set(id), "from")}</Field>
              <Field label="到账户">{accountChips(toAccountId, (id) => toAccountId.set(id), "to")}</Field>
            </>
          ) : (
            <>
              <Field label="分类">
                <View class="flex-row flex-wrap gap-2">
                  {cats().map((c) => (
                    <Button
                      testID={`cat-${c.name}`}
                      selected={category() === c.name}
                      onPress={() => category.set(c.name)}
                      class="group w-16 items-center gap-1 rounded-lg py-2 active:bg-accent selected:bg-secondary"
                    >
                      <Text class="text-2xl">{c.icon}</Text>
                      <Text class="text-xs text-muted-foreground group-selected:font-semibold group-selected:text-foreground">{c.name}</Text>
                    </Button>
                  ))}
                </View>
              </Field>
              <Field label="账户">{accountChips(accountId, (id) => accountId.set(id), "account")}</Field>
            </>
          )
        }
        <Field label={props.dateLabel ?? "日期"}>
          <View class="flex-row items-center gap-2">
            <Input testID="date" placeholder="YYYY-MM-DD" value={date()} onChange={(e: { value: string }) => date.set(e.value)} class={`w-36 ${inputClass}`} />
            <Chip label="今天" selected={date() === todayString()} onPress={() => date.set(todayString())} />
            <Chip label="昨天" selected={date() === addDays(todayString(), -1)} onPress={() => date.set(addDays(todayString(), -1))} />
          </View>
        </Field>
        <Field label="备注">
          <Input testID="note" placeholder="可选" value={note()} onChange={(e: { value: string }) => note.set(e.value)} class={inputClass} />
        </Field>
        <Field label="标签（空格分隔，如 #出差 #报销）">
          <Input testID="tags" placeholder="可选" autoCapitalize="none" value={tags()} onChange={(e: { value: string }) => tags.set(e.value)} class={inputClass} />
        </Field>
        {props.extra}
        {() => (error() ? <Text testID="form-error" class="text-sm text-destructive">{error()}</Text> : null)}
        <View class="flex-row gap-2">
          {props.onSubmitAgain ? (
            <Button testID="save-again" onPress={() => submit(props.onSubmitAgain!, true)} class="items-center rounded-(--radius) border border-border px-4 py-3 active:bg-accent">
              <Text class="text-base text-foreground">再记一笔</Text>
            </Button>
          ) : null}
          <View class="flex-1">
            <PrimaryButton testID="save" label={props.submitLabel ?? "保存"} onPress={() => submit(props.onSubmit, false)} />
          </View>
        </View>
      </Card>
    </View>
  );
}
