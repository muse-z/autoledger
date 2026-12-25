// 邮件 → 账目：过滤规则、邮件设置的存取。纯函数，方便测试。

import { DEFAULT_ACCOUNT_ID, type Entry, isChannel, isTime, type Kind } from "./ledger";

export interface MailRule {
  id: string;
  name: string;
  enabled: boolean;
  /** 发件人包含其中任一（不区分大小写）；空表示不限发件人。 */
  senders: string[];
  /** 主题或正文包含其中任一；空表示不限关键词。 */
  keywords: string[];
  exactSubject?: boolean;
  /** 兼容 v1 设置，AI 提取不读取这两个字段。 */
  kind: Kind | "auto";
  /** 猜不出分类时用的分类。 */
  category: string;
}

export interface MailAccount {
  host: string;
  port: number;
  user: string;
  password: string;
  keychain?: boolean;
  mailbox: string;
}

export interface MailSettings {
  cli?: import("./ai").Cli;
  fallback?: import("./ai").Cli;
  account: MailAccount;
  /** 首次拉取最近多少天的邮件。 */
  days: number;
  rules: MailRule[];
  /** 启动时及每 30 分钟自动拉取。 */
  autoFetch: boolean;
  /** 识别出的账目直接入账，不用逐条确认。 */
  autoConfirm: boolean;
  /** 增量拉取的位置。 */
  lastUid: number;
  uidValidity: number;
  lastFetchAt: number;
  /** 已入账或已忽略的邮件键，避免重复。 */
  handled: string[];
}

export interface MailLike {
  uid: number;
  uidValidity: number;
  legacyId?: string;
  from: string;
  subject: string;
  date: string;
  text: string;
}

/** 识别出来、等待确认的一笔账。 */
export interface Candidate {
  issues?: string[];
  evidence?: string;
  original?: string;
  suggestedKind?: import("./ledger").TxKind;
  key: string;
  kind: Kind;
  cents: number;
  category: string;
  note: string;
  date: string;
  /** 交易时刻 HH:MM:SS（或 HH:MM）；不知道就没有。 */
  time?: string;
  /** 支付来源。 */
  channel?: import("./ledger").Channel;
  from: string;
  subject: string;
  rule: string;

  accountId: string;
}

export const MAIL_SETTINGS_KEY = "ledger.mail.v1";
export const MAIL_PENDING_KEY = "ledger.mail.pending.v1";
export const FETCH_INTERVAL_MS = 30 * 60 * 1000;

export const PROVIDERS: { name: string; host: string }[] = [
  { name: "QQ", host: "imap.qq.com" },
  { name: "163", host: "imap.163.com" },
  { name: "126", host: "imap.126.com" },
  { name: "Gmail", host: "imap.gmail.com" },
  { name: "Outlook", host: "outlook.office365.com" },
  { name: "iCloud", host: "imap.mail.me.com" },
];

export function defaultRules(): MailRule[] {
  return [
    {
      id: "bank",
      name: "银行信用卡消费提醒",
      enabled: true,
      senders: ["cmbchina.com", "icbc.com.cn", "ccb.com", "boc.cn", "bankcomm.com", "abchina.com", "spdb.com.cn", "cebbank.com", "cib.com.cn", "citicbank.com", "pingan.com", "cmbc.com.cn"],
      keywords: ["一卡通账户变动通知", "消费", "交易", "支出", "扣款", "入账", "退款"],
      kind: "auto",
      category: "其他",
    },
    {
      id: "shop",
      name: "电商/App 购买收据",
      enabled: true,
      senders: ["apple.com", "jd.com", "taobao.com", "tmall.com", "amazon", "pinduoduo", "meituan"],
      keywords: ["收据", "订单", "receipt", "付款", "支付", "invoice", "发票"],
      kind: "expense",
      category: "购物",
    },
    {
      id: "pay",
      name: "支付宝/微信账单",
      enabled: true,
      senders: ["alipay.com", "tenpay.com", "wechat.com", "weixin.qq.com"],
      keywords: ["账单", "支付", "付款", "交易", "退款"],
      kind: "auto",
      category: "其他",
    },
  ];
}

export function defaultSettings(): MailSettings {
  return {
    account: { host: "imap.qq.com", port: 993, user: "", password: "", mailbox: "INBOX" },
    days: 30,
    rules: defaultRules(),
    autoFetch: false,
    autoConfirm: false,
    lastUid: 0,
    uidValidity: 0,
    lastFetchAt: 0,
    handled: [],
  };
}

export function decodeSettings(raw: string | null): MailSettings {
  const d = defaultSettings();
  if (!raw) return d;
  try {
    const s = JSON.parse(raw);
    return {
      cli: ["pi","codex","claude"].includes(s.cli) ? s.cli : undefined,
      fallback: ["pi","codex","claude"].includes(s.fallback) ? s.fallback : undefined,
      account: { ...d.account, ...(s.account ?? {}) },
      days: Number(s.days) > 0 ? Number(s.days) : d.days,
      rules: Array.isArray(s.rules) ? s.rules : d.rules,
      autoFetch: !!s.autoFetch,
      autoConfirm: !!s.autoConfirm,
      lastUid: Number(s.lastUid) || 0,
      uidValidity: Number(s.uidValidity) || 0,
      lastFetchAt: Number(s.lastFetchAt) || 0,
      handled: Array.isArray(s.handled) ? s.handled : [],
    };
  } catch {
    return d;
  }
}

export function decodePending(raw: string | null): Candidate[] {
  if (!raw) return [];
  try {
    const p = JSON.parse(raw);
    return Array.isArray(p)
      ? p.filter((c) => c && typeof c.key === "string" && Number.isSafeInteger(c.cents)).map((c) => ({ accountId: DEFAULT_ACCOUNT_ID, ...c }))
      : [];
  } catch {
    return [];
  }
}

/** "a, b，c d" → ["a","b","c","d"] */
export function splitList(text: string): string[] {
  return text
    .split(/[,，;；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** IMAP SEARCH 的日期格式：2-Dec-2026 */
export function imapDate(d: Date): string {
  return `${d.getDate()}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;
}

export function sinceDate(days: number, now: Date = new Date()): string {
  return imapDate(new Date(now.getTime() - Math.max(1, days) * 86400000));
}

/** 所有启用的规则都限定了发件人时，才让服务器按发件人过滤，否则会漏掉只按关键词的规则。 */
export function serverSenders(rules: readonly MailRule[]): string[] {
  const on = rules.filter((r) => r.enabled);
  if (!on.length || on.some((r) => r.senders.length === 0)) return [];
  return [...new Set(on.flatMap((r) => r.senders))];
}

export function matchRule(mail: MailLike, rules: readonly MailRule[]): MailRule | null {
  const from = mail.from.toLowerCase();
  const address = (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim();
  const domain = address.split("@").pop() ?? "";
  const body = `${mail.subject}\n${mail.text}`.toLowerCase();
  for (const r of rules) {
    if (!r.enabled || (r.senders.length === 0 && r.keywords.length === 0)) continue;
    const senderOk = r.senders.length === 0 || r.senders.some((s) => {
      const token = s.trim().toLowerCase();
      if (token.includes("@")) return address === token;
      if (token.includes(".")) return domain === token || domain.endsWith("." + token);
      return !!token && from.includes(token);
    });
    const keywordOk = r.exactSubject
      ? r.keywords.some(k => !!k.trim() && mail.subject.trim() === k.trim())
      : r.keywords.length === 0 || r.keywords.some((k) => body.includes(k.toLowerCase()));
    if (senderOk && keywordOk) return r;
  }
  return null;
}

export function mailKey(account: MailAccount, mail: MailLike): string {
  return `${account.user.trim().toLowerCase()}|${account.mailbox}|${mail.uidValidity}|${mail.uid}`;
}

export function candidateToEntry(c: Candidate, id: string, now: number, accountIds?: ReadonlySet<string>): Entry {
  const accountId = !accountIds || accountIds.has(c.accountId) ? c.accountId : DEFAULT_ACCOUNT_ID;
  return {
    id, kind: c.kind, cents: c.cents, category: c.category, note: c.note, date: c.date, createdAt: now, source: c.key, accountId, tags: [],
    ...(typeof c.time === "string" && isTime(c.time) ? { time: c.time } : {}),
    ...(isChannel(c.channel) ? { channel: c.channel } : {}),
  };
}
