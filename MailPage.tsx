import { collectInbox } from "./inbox";
import process from "process";
import { type Accessor, computed, type JSX, signal, Storage, Text, View } from "nsh";

import { Mail } from "mail-native";
import { CLIS, eligible, possibleDuplicate, review, ruleDraft, rulePrompt, transactionPrompt } from "./ai";
import { type Category, channelLabel, type Entry, formatCents, newId, todayString } from "./ledger";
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
  matchRule, mailKey,
  PROVIDERS,
  serverSenders,
  sinceDate,
  splitList,
} from "./mail";
import { Card, Chip, TextInput, Button } from "./ui";

const mobile = process.platform === "ios" || process.platform === "android";

export interface MailController {
  canAccept: (c: Candidate) => boolean;
  testCli: () => Promise<void>;
  cliStatus: Accessor<string>;
  generateRule: (description: string) => Promise<void>;
  draft: Accessor<MailRule | undefined>;
  applyDraft: () => void;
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
export function createMailController(deps: { tombstones?: () => Record<string,number>; ready: Promise<void>; categories: Accessor<Category[]>; entries: Accessor<Entry[]>; accounts: Accessor<Account[]>; addEntries: (list: Entry[]) => Promise<void> }): MailController {
  const settings = signal<MailSettings>(decodeSettings(null));
  const pending = signal<Candidate[]>([]);
  const busy = signal(false);
  const status = signal("");
  const error = signal("");
  const ruleIds = signal<string[]>(settings().rules.map((r) => r.id));

  const saveSettings = () => {
    const s = settings();
    Storage.setItem(MAIL_SETTINGS_KEY, JSON.stringify({ ...s, account: { ...s.account, password: "" } })).catch(() => error.set("保存设置失败：存储空间不足"));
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
      const changed = account.user !== s.account.user || account.host !== s.account.host || account.port !== s.account.port;
      if (changed) account.password = "";
      if (changed || patch.password !== undefined) account.keychain = false;
      const moved = changed || account.mailbox !== s.account.mailbox;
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
    keychain: !!s.account.keychain,
    mailbox: s.account.mailbox.trim() || "INBOX",
    since: sinceDate(s.days),
    expectedValidity: s.uidValidity,
    afterUid: s.uidValidity && s.lastUid ? s.lastUid : 0,
    limit: 20,
    senders: serverSenders(s.rules),
  });

  const configured = () => {
    const a = settings().account;
    return !!(a.host.trim() && a.user.trim() && (a.password || a.keychain));
  };

  const testConnection = async () => {
    if (busy()) return;
    busy.set(true);
    error.set("");
    status.set("正在连接…");
    try {
      const before = settings();
      const saved = await Mail.test(options(before));
      if (before !== settings()) { status.set("设置已更改，请重新测试"); return; }
      if (saved) updateSettings(x => ({ ...x, account: { ...x.account, keychain: true, password: "" } }));
      status.set(saved ? "连接成功，授权码已存入 Mac 钥匙串" : "连接成功");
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
    updateSettings((s) => ({ ...s, handled: [...s.handled, ...keys] }));

  const draft = signal<MailRule | undefined>(undefined);
  const cliStatus = signal("");
  const testCli = async () => {
    if (busy()) return;
    const cli = settings().cli;
    if (!cli) { cliStatus.set("请先选择 CLI"); return; }
    busy.set(true);
    cliStatus.set(`正在测试 ${cli}…`);
    try {
      // A fresh id keeps a cached success from hiding a subsequent logout.
      const raw = await Mail.analyze(cli, `测试编号 ${newId()}。只输出 JSON {"transactions":[{"cents":整数分}]}。虚构邮件：咖啡消费人民币18.90元，余额99元。只提取消费。`);
      const rows = JSON.parse(raw)?.transactions;
      if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.cents !== 1890)
        throw Error("未正确提取测试金额");
      cliStatus.set(`${cli} 测试通过，识别到消费 18.90 元`);
    } catch (e) {
      cliStatus.set(`${cli} 测试失败，${String(e)}`);
    } finally {
      busy.set(false);
    }
  };

  const generateRule = async (description: string) => {
    const cli = settings().cli;
    if (busy() || !cli || !description.trim()) return;
    draft.set(undefined);
    busy.set(true);
    error.set("");
    try {
      draft.set(ruleDraft(await Mail.analyze(cli, rulePrompt(description)), newId()));
    } catch (e) {
      error.set(String(e));
    } finally {
      busy.set(false);
    }
  };
  const applyDraft = () => {
    const r = draft();
    if (!r || busy()) return;
    updateSettings(s => ({ ...s, rules: [r, ...s.rules], lastUid: 0 }));
    ruleIds.set(settings().rules.map(x => x.id));
    draft.set(undefined);
  };

  const canAccept = (c: Candidate) => eligible(c, deps.accounts(), deps.categories())
    && !possibleDuplicate(c, pending().filter(other => other.key !== c.key))
    && !possibleDuplicate(c, deps.entries());
  const commit = async (list: Candidate[]) => {
    const safe = list.filter(canAccept);
    if (!safe.length) return;
    const now = Date.now();
    await deps.addEntries(safe.map(c => candidateToEntry(c, newId(), now)));
    const keys = safe.map(c => c.key);
    markHandled(keys);
    pending.set(pending().filter(c => !keys.includes(c.key)));
    await Storage.setItem(MAIL_PENDING_KEY, JSON.stringify(pending()));
  };

  const fetchNow = async () => {
    if (busy()) return;
    if (!configured()) {
      error.set("请先填写邮箱服务器、账号和授权码");
      return;
    }
    const s = settings();
    if (!s.cli) { error.set("请先选择本地 CLI 并确认邮件处理范围"); return; }
    busy.set(true);
    error.set("");
    status.set("正在拉取邮件…");
    try {
      await deps.ready;
      const mails = await Mail.fetch(options(s));
      const seen = known();
      const found: Candidate[] = [];
      for (const m of mails) {
        const rule = matchRule(m, s.rules);
        if (!rule || (m.legacyId && seen.has(m.legacyId)) || seen.has(mailKey(s.account, m))) continue;
        if (settings() !== s) throw Error("设置已更改，请重新拉取");
        status.set(`正在解析 UID ${m.uid}`);
        const prompt = transactionPrompt(m, deps.accounts(), deps.categories());
        let raw: string;
        try { raw = await Mail.analyze(s.cli, prompt); }
        catch (e) {
          if (!s.fallback || s.fallback === s.cli || settings() !== s) throw e;
          raw = await Mail.analyze(s.fallback, prompt);
        }
        const rows = review(raw, m, s, rule, deps.accounts(), deps.categories(), todayString());
        for (const c of rows) {
          if (seen.has(c.key)) continue;
          if (possibleDuplicate(c, [...deps.entries(), ...pending(), ...found])) {
            c.issues!.push("疑似重复交易");
            for (const other of found) if (possibleDuplicate(c, [other])) other.issues!.push("疑似重复交易");
          }
          found.push(c);
          seen.add(c.key);
        }
      }
      if (settings() !== s) throw Error("设置已更改，请重新拉取");
      // Persist candidates before advancing the mailbox cursor, including automatic imports.
      const next = [...found, ...pending()];
      await Storage.setItem(MAIL_PENDING_KEY, JSON.stringify(next));
      pending.set(next);
      if (settings() !== s) throw Error("设置已更改，请重新拉取");
      const validity = mails[0]?.uidValidity ?? s.uidValidity;
      const lastUid = mails.reduce((n, m) => Math.max(n, m.uid), validity === s.uidValidity ? s.lastUid : 0);
      updateSettings(x => ({ ...x, lastUid, uidValidity: validity, lastFetchAt: Date.now() }));
      const auto = s.autoConfirm ? found.filter(canAccept) : [];
      await commit(auto);
      status.set(`新邮件 ${mails.length} 封，` + (auto.length ? `已自动入账 ${auto.length} 笔` : `识别出 ${found.length} 笔待确认`)
        + (mails.length === 20 ? "，再次拉取可继续下一页" : ""));
    } catch (e) {
      status.set("");
      error.set(String((e as Error)?.message ?? e));
    } finally {
      busy.set(false);
    }
  };

  const acceptList = async (list: Candidate[]) => {
    if (busy()) return;
    busy.set(true);
    try { await commit(list); }
    catch { error.set("入账未完成，请检查存储并核对明细"); }
    finally { busy.set(false); }
  };
  const accept = (key: string) => void acceptList(pending().filter(c => c.key === key));
  const acceptAll = () => void acceptList(pending());
  const resolve = (key: string) => {
    markHandled([key]);
    pending.set(pending().filter((x) => x.key !== key));
    savePending();
  };
  const dismiss = (key: string) => {
    if (busy()) return;
    markHandled([key]);
    pending.set(pending().filter((x) => x.key !== key));
    savePending();
  };

  // The worker commits both results and IMAP cursor in SQLite. Acknowledge
  // only after both Mac writes finish. Replays use stable entry IDs and sources.
  let reading = false;
  const drainInbox = async () => {
    if (reading || busy()) return;
    reading = true;
    try {
      const key = "ledger.inbox.seq";
      const after = Number(await Storage.getItem(key) || 0);
      const rows = JSON.parse(await Mail.inbox(after));
      if (!rows.length || busy()) return;
      busy.set(true);
      try {
        const batch = collectInbox(rows, after, deps.entries(), pending(), settings().handled,
          deps.accounts(), deps.categories(), deps.tombstones?.() ?? {}, Date.now());
        if (batch.ready.length) await deps.addEntries(batch.ready);
        if (batch.review.length) {
          const next = [...batch.review, ...pending()];
          await Storage.setItem(MAIL_PENDING_KEY, JSON.stringify(next));
          pending.set(next);
        }
        await Storage.setItem(key, String(batch.after));
        status.set(`后台邮件入账 ${batch.ready.length} 笔，待确认 ${batch.review.length} 笔`);
      } finally { busy.set(false); }
    } catch { error.set("后台账目读取失败，将自动重试"); }
    finally { reading = false; }
  };

  Promise.all([Storage.getItem(MAIL_SETTINGS_KEY), Storage.getItem(MAIL_PENDING_KEY), deps.ready]).then(([rawSettings, rawPending]) => {
    settings.set(decodeSettings(rawSettings));
    if (settings().account.password) {
      // Reading the old settings must not erase the only copy before a login test.
      status.set("请测试连接，将旧授权码保存到 Mac 钥匙串");
    }
    ruleIds.set(settings().rules.map((r) => r.id));
    pending.set(decodePending(rawPending).filter(c => !known().has(c.key)));
    if (process.platform === "macos" && process.dataDir) {
      void drainInbox();
      setInterval(() => void drainInbox(), 30000);
    }
    if (!mobile && settings().cli && settings().autoFetch && configured()) void fetchNow();
  }).catch(() => error.set("账本或邮件设置读取失败"));
  setInterval(() => {
    if (!mobile && settings().cli && settings().autoFetch && configured()) void fetchNow();
  }, FETCH_INTERVAL_MS);

  return {
    canAccept, draft, generateRule, applyDraft, testCli, cliStatus,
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
        <TextInput
          testID={`rule-name-${props.id}`}
          defaultValue={initial.name}
          onChange={(e: { value: string }) => m.updateRule(props.id, { name: e.value })}
          class="flex-1"
        />
        <Chip
          testID={`rule-enabled-${props.id}`}
          label={rule()?.enabled ? "已启用" : "已停用"}
          selected={!!rule()?.enabled}
          onPress={() => m.updateRule(props.id, { enabled: !rule()?.enabled })}
        />
      </View>
      <Field label="发件人包含（逗号分隔，留空不限）">
        <TextInput
          testID={`rule-senders-${props.id}`}
          defaultValue={initial.senders.join(", ")}
          placeholder="例如 cmbchina.com, 95555"
          onChange={(e: { value: string }) => m.updateRule(props.id, { senders: splitList(e.value) })}

        />
      </Field>
      <Chip label="精确匹配邮件主题" selected={!!rule()?.exactSubject}
        onPress={() => m.updateRule(props.id, { exactSubject: !rule()?.exactSubject })} />
      <Field label={rule()?.exactSubject ? "完整主题（逗号分隔，必填）" : "主题或正文包含（逗号分隔，留空不限）"}>
        <TextInput
          testID={`rule-keywords-${props.id}`}
          defaultValue={initial.keywords.join(", ")}
          placeholder="例如 消费, 交易提醒"
          onChange={(e: { value: string }) => m.updateRule(props.id, { keywords: splitList(e.value) })}

        />
      </Field>
      <Button label="删除这条规则" variant="danger" onPress={() => m.removeRule(props.id)} />
    </View>
  );
}

export function MailPage(props: { section?: "review" | "models" | "rules" | "mail"; mail: MailController; onEdit?: (c: Candidate) => void }) {
  const m = props.mail;
  const show = (name: string) => !props.section || props.section === name;
  const s = m.settings;
  const description = signal("");
  const expanded = signal("");
  return (
    <>
      {props.section && props.section !== "mail" ? <>
        {() => m.error() ? <Text class="text-sm text-destructive">{m.error()}</Text> : null}
        {() => m.status() ? <Text class="text-sm text-muted-foreground">{m.status()}</Text> : null}
      </> : null}
      {mobile ? <Card title="邮件导入">
        <Text class="text-sm text-foreground">请在 Mac 上配置邮件规则并运行 AI 解析。手机可在「我的」的导入页面选择旧版账本.json。</Text>
      </Card> : !show("models") ? null : <Card title="本地 AI · Mac">
        <Text class="text-xs text-muted-foreground">选择 CLI 即允许它处理匹配邮件的标题、正文及账户名称，内容可能发送至该服务的云端。备用服务仅在调用失败时使用。</Text>
        <View class="flex-row flex-wrap gap-2">
          {CLIS.map(cli => <Chip label={cli} selected={s().cli === cli}
            onPress={() => m.updateSettings(x => ({ ...x, cli: cli === x.cli ? undefined : cli, fallback: undefined }))} />)}
        </View>
        <Text class="text-xs text-muted-foreground">备用 CLI（可选，再点取消）</Text>
        <View class="flex-row flex-wrap gap-2">
          {CLIS.map(cli => <Chip label={cli} selected={s().fallback === cli}
            onPress={() => m.updateSettings(x => ({ ...x, fallback: cli === x.cli || cli === x.fallback ? undefined : cli }))} />)}
        </View>
        <Button testID="test-cli" label="用虚构交易测试主 CLI" disabled={m.busy()} onPress={() => void m.testCli()} />
        {() => m.cliStatus() ? <Text class="text-sm text-foreground">{m.cliStatus()}</Text> : null}
      </Card>}
      {!mobile && show("rules") ? <Card title="AI 辅助配置">
        <TextInput placeholder="例如，只识别招行一卡通账户变动通知"
          onChange={(e: { value: string }) => description.set(e.value)} />
        <Button label="生成过滤规则" onPress={() => void m.generateRule(description())} />
        {() => m.draft() ? <View class="gap-2">
          <Text class="text-sm text-foreground">{m.draft()!.name + " · " + m.draft()!.senders.join(", ") + " · " + m.draft()!.keywords.join(", ")}</Text>
          <Button label="确认添加并重新扫描" onPress={m.applyDraft} />
        </View> : null}
      </Card> : null}
      {show("review") ? <Card title="待确认">
        {() =>
          m.pending().length === 0 ? (
            <Text class="text-sm text-muted-foreground">没有待确认的账目</Text>
          ) : (
            <>
              <Button testID="accept-all" label={`仅入账无歧义记录（${m.pending().filter(m.canAccept).length} 笔）`} onPress={m.acceptAll} />
              {m.pending().map((c) => (
                <View class="gap-1 border-t border-border pt-3">
                  <View class="flex-row items-center gap-3">
                    <View class="flex-1 gap-0.5">
                      <Text class="text-base text-foreground">{c.note ? `${c.category} · ${c.note}` : c.category}</Text>
                      <Text class="text-xs text-muted-foreground">{[c.time ? `${c.date} ${c.time}` : c.date, channelLabel(c.channel), c.rule].filter(Boolean).join(" · ")}</Text>
                    </View>
                    <Text class={c.kind === "income" ? "text-base font-semibold text-chart-2" : "text-base font-semibold text-foreground"}>
                      {`${c.kind === "income" ? "+" : "-"}${formatCents(c.cents)}`}
                    </Text>
                  </View>
                  <Text class="text-xs text-muted-foreground line-clamp-1">{`${c.from} — ${c.subject}`}</Text>
                  {!m.canAccept(c) ? <Text class="text-sm text-destructive">{c.issues?.join(" · ") || "请核对账户、分类与重复记录"}</Text> : null}
                  {c.evidence ? <Text class="text-xs text-muted-foreground">{c.evidence}</Text> : null}
                  {c.original ? <Button label="展开或收起原文" onPress={() => expanded.set(expanded() === c.key ? "" : c.key)} /> : null}
                  {() => expanded() === c.key ? <Text class="text-sm text-foreground">{c.original}</Text> : null}
                  <View class="flex-row gap-2">
                    {m.canAccept(c) ? <Button label="入账" testID={`accept-${c.key}`} onPress={() => m.accept(c.key)} /> : null}
                    {props.onEdit ? <Button label="修改后入账" testID={`edit-${c.key}`} onPress={() => !m.busy() && props.onEdit!(c)} /> : null}
                    <Button label="忽略" testID={`dismiss-${c.key}`} onPress={() => m.dismiss(c.key)} />
                  </View>
                </View>
              ))}
            </>
          )
        }
      </Card> : null}

      {mobile || !show("mail") ? null : <>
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
          <TextInput
            testID="days"
            keyboardType="number-pad"
            value={String(s().days)}
            onChange={(e: { value: string }) => {
              const n = Number.parseInt(e.value, 10);
              if (n > 0 && n <= 365) m.updateSettings((x) => ({ ...x, days: n }));
            }}
            class="w-16"
          />
          <Text class="text-sm text-foreground">天的邮件</Text>
        </View>
        <Button label="重扫所选天数（保留去重记录）" disabled={m.busy()} onPress={() => m.updateSettings(x => ({...x, lastUid: 0}))} />
        <Button variant="primary" testID="fetch" label={m.busy() ? "处理中…" : "立即拉取"} busy={m.busy()} disabled={m.busy()} onPress={() => void m.fetchNow()} />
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
              <TextInput testID="host" value={s().account.host} autoCapitalize="none" autoCorrect={false} onChange={(e: { value: string }) => m.updateAccount({ host: e.value })}  />
            </Field>
          </View>
          <View class="w-20">
            <Field label="端口">
              <TextInput
                testID="port"
                keyboardType="number-pad"
                value={String(s().account.port)}
                onChange={(e: { value: string }) => {
                  const n = Number.parseInt(e.value, 10);
                  if (n > 0 && n < 65536) m.updateAccount({ port: n });
                }}

              />
            </Field>
          </View>
        </View>
        <Field label="邮箱账号">
          <TextInput testID="user" value={s().account.user} placeholder="you@qq.com" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" onChange={(e: { value: string }) => m.updateAccount({ user: e.value })}  />
        </Field>
        <Field label="授权码">
          <TextInput testID="password" value={s().account.password} masked autoComplete="off" placeholder={s().account.keychain ? "已存入钥匙串" : "不是登录密码"} onChange={(e: { value: string }) => m.updateAccount({ password: e.value })}  />
        </Field>
        <Field label="文件夹">
          <TextInput testID="mailbox" value={s().account.mailbox} autoCapitalize="none" onChange={(e: { value: string }) => m.updateAccount({ mailbox: e.value })}  />
        </Field>
        <Text class="text-xs text-muted-foreground">
          QQ、163、126 邮箱要先在网页版「设置 → 账户」里开启 IMAP 服务并生成授权码，这里填授权码；Gmail 和 iCloud 填应用专用密码。Mac 测试连接成功后保存到钥匙串，未保存时只在本次运行有效。拉取用只读方式，不会把邮件标成已读。
        </Text>
        <Button testID="test-connection" label="测试连接并在 Mac 存入钥匙串" disabled={m.busy()} onPress={() => void m.testConnection()} />
      </Card>

      </>}
      {mobile || !show("rules") ? null : <>
      <Card title="过滤规则">
        <Text class="text-xs text-muted-foreground">
          按顺序匹配发件人和关键词。开启精确匹配时只检查完整主题。
        </Text>
        {() => m.ruleIds().map((id) => <RuleEditor id={id} mail={m} />)}
        <View class="flex-row gap-2">
          <Button testID="add-rule" label="添加规则" onPress={m.addRule} />
          <Button testID="reset-rules" label="恢复默认规则" onPress={m.resetRules} />
        </View>
      </Card>
      </>}
    </>
  );
}
