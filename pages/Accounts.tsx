import { computed, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { type AppCtx } from "../context";
import {
  type Account,
  ACCOUNT_TYPES,
  type AccountType,
  centsToInput,
  DEFAULT_ACCOUNT_ID,
  formatCents,
  netWorth,
  newId,
  parseAmount,
  sortEntries,
  summarize,
} from "../ledger";
import { Card, Chip, Field, inputClass, LinkButton, ListRow, PrimaryButton, SecondaryButton } from "../ui";
import { EntryList } from "./EntryList";

const typeInfo = (t: AccountType) => ACCOUNT_TYPES.find((x) => x.value === t) ?? ACCOUNT_TYPES[ACCOUNT_TYPES.length - 1];

function AccountRow(props: { app: AppCtx; account: Account }) {
  const { store, nav } = props.app;
  const a = props.account;
  const bal = () => store.balances().get(a.id) ?? 0;
  return (
    <ListRow
      testID={`account-${a.id}`}
      icon={typeInfo(a.type).icon}
      title={a.name}
      subtitle={[typeInfo(a.type).label, a.excludeFromTotal ? "不计入净资产" : "", a.archived ? "已归档" : ""].filter(Boolean).join(" · ")}
      right={<Text testID={`balance-${a.id}`} class={bal() < 0 ? "text-base font-semibold text-destructive" : "text-base font-semibold text-foreground"}>{formatCents(bal())}</Text>}
      onPress={() => nav.push({ name: "accountTx", id: a.id })}
    />
  );
}

export function AccountsPage(props: { app: AppCtx }) {
  const { store, nav } = props.app;
  const showArchived = signal(false);
  const worth = computed(() => netWorth(store.activeAccounts(), store.balances()));
  const archived = computed(() => store.accounts().filter((a) => a.archived));
  return (
    <View class="gap-4">
      <Card>
        <Text class="text-xs text-muted-foreground">净资产</Text>
        <Text testID="net-worth" class="text-3xl font-semibold text-foreground">{formatCents(worth().net)}</Text>
        <View class="flex-row gap-6">
          <Text class="text-sm text-muted-foreground">{`资产 ${formatCents(worth().assets)}`}</Text>
          <Text class="text-sm text-muted-foreground">{`负债 ${formatCents(worth().liabilities)}`}</Text>
        </View>
      </Card>
      <View class="flex-row gap-2">
        <View class="flex-1">
          <SecondaryButton testID="add-account" label="＋ 添加账户" onPress={() => nav.push({ name: "account" })} />
        </View>
        <View class="flex-1">
          <SecondaryButton testID="transfer" label="⇄ 转账" onPress={() => nav.push({ name: "edit", kind: "transfer" })} />
        </View>
      </View>
      <Card title="账户">
        {store.activeAccounts().map((a) => (
          <AccountRow app={props.app} account={a} />
        ))}
      </Card>
      {() =>
        archived().length ? (
          <Card title={`已归档（${archived().length}）`} right={<LinkButton label={showArchived() ? "收起" : "展开"} onPress={() => showArchived.set(!showArchived())} />}>
            {showArchived() ? archived().map((a) => <AccountRow app={props.app} account={a} />) : null}
          </Card>
        ) : null
      }
    </View>
  );
}

/** 一个账户的流水。 */
export function AccountTxPage(props: { app: AppCtx; id: string }) {
  const { store, nav } = props.app;
  const account = computed(() => store.accounts().find((a) => a.id === props.id));
  const entries = computed(() => sortEntries(store.entries().filter((e) => e.accountId === props.id || e.toAccountId === props.id)));
  const flow = computed(() => {
    let inflow = 0;
    let outflow = 0;
    for (const e of entries()) {
      if (e.kind === "income" || (e.kind === "transfer" && e.toAccountId === props.id)) inflow += e.cents;
      else outflow += e.cents;
    }
    return { inflow, outflow };
  });
  return (
    <View class="gap-4">
      {() => {
        const a = account();
        if (!a) return <Text class="text-sm text-muted-foreground">账户不存在</Text>;
        return (
          <Card title={`${typeInfo(a.type).icon} ${a.name}`} right={<LinkButton testID="edit-account" label="编辑" onPress={() => nav.push({ name: "account", id: a.id })} />}>
            <Text class="text-xs text-muted-foreground">当前余额</Text>
            <Text testID="account-balance" class="text-3xl font-semibold text-foreground">{formatCents(store.balances().get(a.id) ?? 0)}</Text>
            <Text class="text-sm text-muted-foreground">{`初始 ${formatCents(a.initialCents)} · 流入 ${formatCents(flow().inflow)} · 流出 ${formatCents(flow().outflow)}`}</Text>
            <View class="flex-row gap-2">
              <View class="flex-1">
                <SecondaryButton label="记一笔" onPress={() => nav.push({ name: "edit", accountId: a.id })} />
              </View>
              <View class="flex-1">
                <SecondaryButton label="转账" onPress={() => nav.push({ name: "edit", kind: "transfer", accountId: a.id })} />
              </View>
            </View>
          </Card>
        );
      }}
      <EntryList app={props.app} entries={entries()} empty="这个账户还没有记录" />
    </View>
  );
}

/** "-1,234.5" → -123450；空串为 0。 */
function parseSigned(text: string): number | null {
  const t = text.replace(/[,\s]/g, "");
  if (t === "" || t === "-" || t === "0") return 0;
  const neg = t.startsWith("-");
  const c = parseAmount(neg ? t.slice(1) : t);
  return c === null ? null : neg ? -c : c;
}

/** 新建或编辑账户。 */
export function AccountEditPage(props: { app: AppCtx; id?: string }) {
  const { store, nav } = props.app;
  const existing = props.id ? store.accounts().find((a) => a.id === props.id) : undefined;
  const name = signal(existing?.name ?? "");
  const type = signal<AccountType>(existing?.type ?? "debit");
  const initial = signal(existing ? (existing.initialCents < 0 ? "-" : "") + centsToInput(Math.abs(existing.initialCents)).replace(/^0$/, "") : "");
  const exclude = signal(existing?.excludeFromTotal ?? false);
  const error = signal("");

  const save = () => {
    const n = name().trim();
    if (!n) return error.set("请填写账户名称");
    if (store.accounts().some((a) => a.name === n && a.id !== existing?.id)) return error.set("已有同名账户");
    const cents = parseSigned(initial());
    if (cents === null) return error.set("初始余额格式不对，例如 1000 或 -2500.50");
    store.upsertAccount({
      id: existing?.id ?? newId(),
      name: n,
      type: type(),
      initialCents: cents,
      archived: existing?.archived ?? false,
      excludeFromTotal: exclude(),
    });
    nav.pop();
  };

  return (
    <View class="gap-4">
      <Card>
        <Field label="账户名称">
          <Input testID="account-name" value={name()} placeholder="例如 招商银行储蓄卡" onChange={(e: { value: string }) => name.set(e.value)} class={inputClass} />
        </Field>
        <Field label="类型">
          <View class="flex-row flex-wrap gap-2">
            {ACCOUNT_TYPES.map((t) => (
              <Chip testID={`account-type-${t.value}`} label={`${t.icon} ${t.label}`} selected={type() === t.value} onPress={() => type.set(t.value)} />
            ))}
          </View>
        </Field>
        <Field label="初始余额（信用卡欠款填负数）">
          <Input testID="account-initial" value={initial()} keyboardType="numbers-and-punctuation" placeholder="0" onChange={(e: { value: string }) => initial.set(e.value)} class={inputClass} />
        </Field>
        <Chip testID="account-exclude" label={exclude() ? "不计入净资产：是" : "不计入净资产：否"} selected={exclude()} onPress={() => exclude.set(!exclude())} />
        {() => (error() ? <Text testID="account-error" class="text-sm text-destructive">{error()}</Text> : null)}
        <PrimaryButton testID="save-account" label="保存" onPress={save} />
      </Card>
      {existing && existing.id !== DEFAULT_ACCOUNT_ID ? (
        <Card title="更多">
          <SecondaryButton
            testID="archive-account"
            label={existing.archived ? "取消归档" : "归档（记录保留，不再出现在选择列表）"}
            onPress={() => {
              store.upsertAccount({ ...existing, archived: !existing.archived });
              nav.pop();
            }}
          />
          <SecondaryButton
            testID="delete-account"
            danger
            label="删除账户"
            onPress={() => {
              if (store.deleteAccount(existing.id)) nav.popToRoot();
              else error.set("这个账户有记录，不能删除，可以归档");
            }}
          />
          <Text class="text-xs text-muted-foreground">{`本账户共 ${store.entries().filter((e) => e.accountId === existing.id || e.toAccountId === existing.id).length} 笔记录，净流水 ${formatCents(summarize(store.entries().filter((e) => e.accountId === existing.id)).balance)}`}</Text>
        </Card>
      ) : null}
    </View>
  );
}
