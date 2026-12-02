import { type Accessor, computed, type JSX, signal, Storage, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Mail } from "mail-native";
import { CATEGORIES, type Entry, formatCents, type Kind, newId, todayString } from "./ledger";
import { type Account } from "./ledger";
import {
  type Candidate,
  candidateToEntry,
  decodePending,
  decodeSettings,
  defaultRules,
  FETCH_INTERVAL_MS,
  MAIL_PENDING_KEY,
  MAIL_SETTINGS_KEY,
  type MailAccount,
  type MailRule,
  type MailSettings,
  parseMail,
  PROVIDERS,
  serverSenders,
  sinceDate,
  splitList,
} from "./mail";
import { Card, Chip, inputClass, PrimaryButton, SecondaryButton } from "./ui";

export interface MailController {
  settings: Accessor<MailSettings>;
  pending: Accessor<Candidate[]>;
  busy: Accessor<boolean>;
  status: Accessor<string>;
  error: Accessor<string>;
  ruleIds: Accessor<string[]>;
  updateSettings: (fn: (s: MailSettings) => MailSettings) => void;
  updateAccount: (patch: Partial<MailAccount>) => void;
  updateRule: (id: string, patch: Partial<MailRule>) => void;
  addRule: () => void;
  removeRule: (id: string) => void;
  resetRules: () => void;
  testConnection: () => Promise<void>;
  fetchNow: () => Promise<void>;
  accept: (key: string) => void;
  acceptAll: () => void;
  dismiss: (key: string) => void;
  /** 在编辑页改过后入账：从待确认里移除并标为已处理（账目由编辑页保存）。 */
  resolve: (key: string) => void;
}

/** 邮件导入的状态与动作。放在 App 层，切换页面时自动拉取照常进行。 */
export function createMailController(deps: { entries: Accessor<Entry[]>; accounts: Accessor<Account[]>; addEntries: (list: Entry[]) => void }): MailController {
  const settings = signal<MailSettings>(decodeSettings(null));
  const pending = signal<Candidate[]>([]);
  const busy = signal(false);
  const status = signal("");
  const error = signal("");
  const ruleIds = signal<string[]>(settings().rules.map((r) => r.id));

  const saveSettings = () => {
    Storage.setItem(MAIL_SETTINGS_KEY, JSON.stringify(settings())).catch(() => error.set("保存设置失败：存储空间不足"));
  };
  const savePending = () => {
    Storage.setItem(MAIL_PENDING_KEY, JSON.stringify(pending())).catch(() => error.set("保存待确认账目失败"));
  };

  const updateSettings = (fn: (s: MailSettings) => MailSettings) => {
    settings.set(fn(settings()));
    saveSettings();
  };
  const updateAccount = (patch: Partial<MailAccount>) =>
    // 换了账号或文件夹，增量位置作废。
    updateSettings((s) => {
      const account = { ...s.account, ...patch };
      const moved = account.user !== s.account.user || account.host !== s.account.host || account.mailbox !== s.account.mailbox;
      return { ...s, account, ...(moved ? { lastUid: 0, uidValidity: 0 } : {}) };
    });
  const updateRule = (id: string, patch: Partial<MailRule>) =>
    updateSettings((s) => ({ ...s, rules: s.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const addRule = () => {
    const rule: MailRule = { id: newId(), name: "新规则", enabled: true, senders: [], keywords: [], kind: "auto", category: "其他" };
    updateSettings((s) => ({ ...s, rules: [...s.rules, rule] }));
    ruleIds.set(settings().rules.map((r) => r.id));
  };
  const removeRule = (id: string) => {
    updateSettings((s) => ({ ...s, rules: s.rules.filter((r) => r.id !== id) }));
    ruleIds.set(settings().rules.map((r) => r.id));
  };
  const resetRules = () => {
    updateSettings((s) => ({ ...s, rules: defaultRules() }));
    ruleIds.set(settings().rules.map((r) => r.id));
  };

  const options = (s: MailSettings) => ({
    host: s.account.host.trim(),
    port: s.account.port,
    user: s.account.user.trim(),
    password: s.account.password,
    mailbox: s.account.mailbox.trim() || "INBOX",
    since: sinceDate(s.days),
    afterUid: s.uidValidity && s.lastUid ? s.lastUid : 0,
    limit: 200,
    senders: serverSenders(s.rules),
  });

  const configured = () => {
    const a = settings().account;
    return !!(a.host.trim() && a.user.trim() && a.password);
  };

  const testConnection = async () => {
    if (busy()) return;
    busy.set(true);
    error.set("");
    status.set("正在连接…");
    try {
      await Mail.test(options(settings()));
      status.set("连接成功");
    } catch (e) {
      status.set("");
      error.set(String((e as Error)?.message ?? e));
    } finally {
      busy.set(false);
    }
  };

  const known = () => {
    const keys = new Set(settings().handled);
    for (const e of deps.entries()) if (e.source) keys.add(e.source);
    for (const c of pending()) keys.add(c.key);
    return keys;
  };

  const markHandled = (keys: string[]) =>
    updateSettings((s) => ({ ...s, handled: [...s.handled, ...keys].slice(-2000) }));

  const fetchNow = async () => {
    if (busy()) return;
    if (!configured()) {
      error.set("请先填写邮箱服务器、账号和授权码");
      return;
    }
    busy.set(true);
    error.set("");
    status.set("正在拉取邮件…");
    try {
      let s = settings();
      let mails = await Mail.fetch(options(s));
      // UIDVALIDITY 变了：UID 重新编号，按天数重新拉一次。
      if (s.uidValidity && mails.length && mails[0].uidValidity !== s.uidValidity) {
        updateSettings((x) => ({ ...x, lastUid: 0, uidValidity: 0 }));
        s = settings();
        mails = await Mail.fetch(options(s));
      }
      const seen = known();
      const today = todayString();
      const found: Candidate[] = [];
      for (const m of mails) {
        const c = parseMail(m, s.rules, s.account, today);
        if (c && !seen.has(c.key)) {
          seen.add(c.key);
          found.push(c);
        }
      }
      const maxUid = mails.reduce((n, m) => Math.max(n, m.uid), s.lastUid);
      updateSettings((x) => ({
        ...x,
        lastUid: maxUid,
        uidValidity: mails[0]?.uidValidity ?? x.uidValidity,
        lastFetchAt: Date.now(),
      }));
      if (s.autoConfirm && found.length) {
        const now = Date.now();
        deps.addEntries(found.map((c) => candidateToEntry(c, newId(), now, new Set(deps.accounts().map((a) => a.id)))));
        markHandled(found.map((c) => c.key));
        status.set(`新邮件 ${mails.length} 封，已自动入账 ${found.length} 笔`);
      } else {
        pending.set([...found, ...pending()]);
        savePending();
        status.set(`新邮件 ${mails.length} 封，识别出 ${found.length} 笔待确认`);
      }
    } catch (e) {
      status.set("");
      error.set(String((e as Error)?.message ?? e));
    } finally {
      busy.set(false);
    }
  };

  const accept = (key: string) => {
    const c = pending().find((x) => x.key === key);
    if (!c) return;
    deps.addEntries([candidateToEntry(c, newId(), Date.now(), new Set(deps.accounts().map((a) => a.id)))]);
    markHandled([key]);
    pending.set(pending().filter((x) => x.key !== key));
    savePending();
  };
  const acceptAll = () => {
    const all = pending();
    if (!all.length) return;
    const now = Date.now();
    deps.addEntries(all.map((c) => candidateToEntry(c, newId(), now, new Set(deps.accounts().map((a) => a.id)))));
    markHandled(all.map((c) => c.key));
    pending.set([]);
    savePending();
  };
  const resolve = (key: string) => {
    markHandled([key]);
    pending.set(pending().filter((x) => x.key !== key));
    savePending();
  };
  const dismiss = (key: string) => {
    markHandled([key]);
    pending.set(pending().filter((x) => x.key !== key));
    savePending();
  };

  Promise.all([Storage.getItem(MAIL_SETTINGS_KEY), Storage.getItem(MAIL_PENDING_KEY)]).then(([rawSettings, rawPending]) => {
    settings.set(decodeSettings(rawSettings));
    ruleIds.set(settings().rules.map((r) => r.id));
    pending.set(decodePending(rawPending));
    if (settings().autoFetch && configured()) void fetchNow();
  });
  setInterval(() => {
    if (settings().autoFetch && configured()) void fetchNow();
  }, FETCH_INTERVAL_MS);

  return {
    settings,
    pending,
    busy,
    status,
    error,
    ruleIds,
    updateSettings,
    updateAccount,
    updateRule,
    addRule,
    removeRule,
    resetRules,
    testConnection,
    fetchNow,
    accept,
    acceptAll,
    dismiss,
    resolve,
  };
}

const KIND_OPTIONS: { value: Kind | "auto"; label: string }[] = [
  { value: "auto", label: "自动判断" },
  { value: "expense", label: "支出" },
  { value: "income", label: "收入" },
];

function Field(props: { label: string; children?: JSX.Element }) {
  return (
    <View class="gap-1">
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      {props.children}
    </View>
  );
}

function RuleEditor(props: { id: string; mail: MailController }) {
  const m = props.mail;
  const rule = computed(() => m.settings().rules.find((r) => r.id === props.id));
  const initial = rule();
  if (!initial) return null;
  return (
    <View class="gap-2 border-t border-border pt-3">
      <View class="flex-row items-center gap-2">
        <Input
          testID={`rule-name-${props.id}`}
          defaultValue={initial.name}
          onChange={(e: { value: string }) => m.updateRule(props.id, { name: e.value })}
          class={`flex-1 ${inputClass}`}
        />
        <Chip
          testID={`rule-enabled-${props.id}`}
          label={rule()?.enabled ? "已启用" : "已停用"}
          selected={!!rule()?.enabled}
          onPress={() => m.updateRule(props.id, { enabled: !rule()?.enabled })}
        />
      </View>
      <Field label="发件人包含（逗号分隔，留空不限）">
        <Input
          testID={`rule-senders-${props.id}`}
          defaultValue={initial.senders.join(", ")}
          placeholder="例如 cmbchina.com, 95555"
          onChange={(e: { value: string }) => m.updateRule(props.id, { senders: splitList(e.value) })}
          class={inputClass}
        />
      </Field>
      <Field label="主题或正文包含（逗号分隔，留空不限）">
        <Input
          testID={`rule-keywords-${props.id}`}
          defaultValue={initial.keywords.join(", ")}
          placeholder="例如 消费, 交易提醒"
          onChange={(e: { value: string }) => m.updateRule(props.id, { keywords: splitList(e.value) })}
          class={inputClass}
        />
      </Field>
      <View class="flex-row flex-wrap items-center gap-2">
        {KIND_OPTIONS.map((o) => (
          <Chip label={o.label} selected={rule()?.kind === o.value} onPress={() => m.updateRule(props.id, { kind: o.value })} />
        ))}
      </View>
      <Field label="默认分类（猜不出时使用）">
        <View class="flex-row flex-wrap gap-2">
          {[...new Set([...CATEGORIES.expense, ...CATEGORIES.income])].map((c) => (
            <Chip label={c} selected={rule()?.category === c} onPress={() => m.updateRule(props.id, { category: c })} />
          ))}
        </View>
      </Field>
      <SecondaryButton label="删除这条规则" danger onPress={() => m.removeRule(props.id)} />
    </View>
  );
}

export function MailPage(props: { mail: MailController; onEdit?: (c: Candidate) => void }) {
  const m = props.mail;
  const s = m.settings;
  return (
    <>
      <Card title="待确认">
        {() =>
          m.pending().length === 0 ? (
            <Text class="text-sm text-muted-foreground">没有待确认的账目</Text>
          ) : (
            <>
              <SecondaryButton testID="accept-all" label={`全部入账（${m.pending().length} 笔）`} onPress={m.acceptAll} />
              {m.pending().map((c) => (
                <View class="gap-1 border-t border-border pt-3">
                  <View class="flex-row items-center gap-3">
                    <View class="flex-1 gap-0.5">
                      <Text class="text-base text-foreground">{c.note ? `${c.category} · ${c.note}` : c.category}</Text>
                      <Text class="text-xs text-muted-foreground">{`${c.date} · ${c.rule}`}</Text>
                    </View>
                    <Text class={c.kind === "income" ? "text-base font-semibold text-chart-2" : "text-base font-semibold text-foreground"}>
                      {`${c.kind === "income" ? "+" : "-"}${formatCents(c.cents)}`}
                    </Text>
                  </View>
                  <Text class="text-xs text-muted-foreground line-clamp-1">{`${c.from} — ${c.subject}`}</Text>
                  <View class="flex-row gap-2">
                    <SecondaryButton label="入账" testID={`accept-${c.key}`} onPress={() => m.accept(c.key)} />
                    {props.onEdit ? <SecondaryButton label="修改后入账" testID={`edit-${c.key}`} onPress={() => props.onEdit!(c)} /> : null}
                    <SecondaryButton label="忽略" testID={`dismiss-${c.key}`} onPress={() => m.dismiss(c.key)} />
                  </View>
                </View>
              ))}
            </>
          )
        }
      </Card>

      <Card title="拉取">
        <View class="flex-row flex-wrap gap-2">
          <Chip
            testID="auto-fetch"
            label={s().autoFetch ? "自动拉取：开（启动时及每 30 分钟）" : "自动拉取：关"}
            selected={s().autoFetch}
            onPress={() => m.updateSettings((x) => ({ ...x, autoFetch: !x.autoFetch }))}
          />
          <Chip
            testID="auto-confirm"
            label={s().autoConfirm ? "识别后直接入账：开" : "识别后直接入账：关"}
            selected={s().autoConfirm}
            onPress={() => m.updateSettings((x) => ({ ...x, autoConfirm: !x.autoConfirm }))}
          />
        </View>
        <View class="flex-row items-center gap-2">
          <Text class="text-sm text-foreground">首次拉取最近</Text>
          <Input
            testID="days"
            keyboardType="number-pad"
            value={String(s().days)}
            onChange={(e: { value: string }) => {
              const n = Number.parseInt(e.value, 10);
              if (n > 0 && n <= 365) m.updateSettings((x) => ({ ...x, days: n }));
            }}
            class={`w-16 ${inputClass}`}
          />
          <Text class="text-sm text-foreground">天的邮件</Text>
        </View>
        <PrimaryButton testID="fetch" label={m.busy() ? "处理中…" : "立即拉取"} busy={m.busy()} disabled={m.busy()} onPress={() => void m.fetchNow()} />
        {() => (m.status() ? <Text testID="mail-status" class="text-sm text-muted-foreground">{m.status()}</Text> : null)}
        {() => (m.error() ? <Text testID="mail-error" class="text-sm text-destructive">{m.error()}</Text> : null)}
        {() =>
          s().lastFetchAt ? (
            <Text class="text-xs text-muted-foreground">{`上次拉取：${new Date(s().lastFetchAt).toLocaleString()}`}</Text>
          ) : null
        }
      </Card>

      <Card title="邮箱账号">
        <View class="flex-row flex-wrap gap-2">
          {PROVIDERS.map((p) => (
            <Chip testID={`provider-${p.name}`} label={p.name} selected={s().account.host === p.host} onPress={() => m.updateAccount({ host: p.host, port: 993 })} />
          ))}
        </View>
        <View class="flex-row gap-2">
          <View class="flex-1">
            <Field label="IMAP 服务器">
              <Input testID="host" value={s().account.host} autoCapitalize="none" autoCorrect={false} onChange={(e: { value: string }) => m.updateAccount({ host: e.value })} class={inputClass} />
            </Field>
          </View>
          <View class="w-20">
            <Field label="端口">
              <Input
                testID="port"
                keyboardType="number-pad"
                value={String(s().account.port)}
                onChange={(e: { value: string }) => {
                  const n = Number.parseInt(e.value, 10);
                  if (n > 0 && n < 65536) m.updateAccount({ port: n });
                }}
                class={inputClass}
              />
            </Field>
          </View>
        </View>
        <Field label="邮箱账号">
          <Input testID="user" value={s().account.user} placeholder="you@qq.com" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" onChange={(e: { value: string }) => m.updateAccount({ user: e.value })} class={inputClass} />
        </Field>
        <Field label="授权码">
          <Input testID="password" value={s().account.password} masked autoComplete="off" placeholder="不是登录密码" onChange={(e: { value: string }) => m.updateAccount({ password: e.value })} class={inputClass} />
        </Field>
        <Field label="文件夹">
          <Input testID="mailbox" value={s().account.mailbox} autoCapitalize="none" onChange={(e: { value: string }) => m.updateAccount({ mailbox: e.value })} class={inputClass} />
        </Field>
        <Text class="text-xs text-muted-foreground">
          QQ、163、126 邮箱要先在网页版「设置 → 账户」里开启 IMAP 服务并生成授权码，这里填授权码；Gmail 和 iCloud 填应用专用密码。授权码只保存在本机。拉取用只读方式，不会把邮件标成已读。
        </Text>
        <SecondaryButton testID="test-connection" label="测试连接" disabled={m.busy()} onPress={() => void m.testConnection()} />
      </Card>

      <Card title="过滤规则">
        <Text class="text-xs text-muted-foreground">
          一封邮件同时满足「发件人包含」和「主题或正文包含」才会被识别；从上到下取第一条匹配的规则。
        </Text>
        {() => m.ruleIds().map((id) => <RuleEditor id={id} mail={m} />)}
        <View class="flex-row gap-2">
          <SecondaryButton testID="add-rule" label="添加规则" onPress={m.addRule} />
          <SecondaryButton testID="reset-rules" label="恢复默认规则" onPress={m.resetRules} />
        </View>
      </Card>
    </>
  );
}
