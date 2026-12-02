// 邮件 → 账目：过滤规则、金额/商户/分类识别、邮件设置的存取。纯函数，方便测试。

import { CATEGORIES, DEFAULT_ACCOUNT_ID, type Entry, type Kind, pad2, parseAmount } from "./ledger";

export interface MailRule {
  id: string;
  name: string;
  enabled: boolean;
  /** 发件人包含其中任一（不区分大小写）；空表示不限发件人。 */
  senders: string[];
  /** 主题或正文包含其中任一；空表示不限关键词。 */
  keywords: string[];
  /** auto：按金额前后的字眼判断收入/支出。 */
  kind: Kind | "auto";
  /** 猜不出分类时用的分类。 */
  category: string;
}

export interface MailAccount {
  host: string;
  port: number;
  user: string;
  password: string;
  mailbox: string;
}

export interface MailSettings {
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
  from: string;
  subject: string;
  date: string;
  text: string;
}

/** 识别出来、等待确认的一笔账。 */
export interface Candidate {
  key: string;
  kind: Kind;
  cents: number;
  category: string;
  note: string;
  date: string;
  from: string;
  subject: string;
  rule: string;
  /** 入哪个账户：按发件人猜（支付宝/微信/银行信用卡），猜不到用默认账户。 */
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
      keywords: ["消费", "交易", "支出", "扣款", "入账", "退款"],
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
      account: { ...d.account, ...(s.account ?? {}) },
      days: Number(s.days) > 0 ? Number(s.days) : d.days,
      rules: Array.isArray(s.rules) ? s.rules : d.rules,
      autoFetch: !!s.autoFetch,
      autoConfirm: !!s.autoConfirm,
      lastUid: Number(s.lastUid) || 0,
      uidValidity: Number(s.uidValidity) || 0,
      lastFetchAt: Number(s.lastFetchAt) || 0,
      handled: Array.isArray(s.handled) ? s.handled.slice(-2000) : [],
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
  const body = `${mail.subject}\n${mail.text}`.toLowerCase();
  for (const r of rules) {
    if (!r.enabled || (r.senders.length === 0 && r.keywords.length === 0)) continue;
    const senderOk = r.senders.length === 0 || r.senders.some((s) => from.includes(s.toLowerCase()));
    const keywordOk = r.keywords.length === 0 || r.keywords.some((k) => body.includes(k.toLowerCase()));
    if (senderOk && keywordOk) return r;
  }
  return null;
}

const NUM = "([0-9][0-9,]*(?:\\.[0-9]{1,2})?)";
const AMOUNT_PATTERNS = [
  new RegExp(`(?:人民币|RMB|CNY|¥|￥)\\s*${NUM}`, "gi"),
  new RegExp(`(?:金额|消费|支出|支付|付款|扣款|合计|总计|实付|应付|订单总额|退款|入账|Total|Amount)\\s*[:：]?\\s*(?:人民币|RMB|CNY|¥|￥|\\$)?\\s*${NUM}`, "gi"),
  new RegExp(`([0-9][0-9,]*\\.[0-9]{2})\\s*元`, "g"),
];
/** 紧挨在金额前面的这些字眼说明它不是交易金额。 */
const NOT_AMOUNT = /(额度|余额|积分|限额|最低还款|账单金额)[^0-9]{0,6}$/;
const INCOME_WORDS = /(退款|退货|入账|存入|收入|到账|转入|返现|收款|工资|薪)/;
const EXPENSE_WORDS = /(消费|支出|支付|付款|扣款|购买|订单)/;

export interface AmountHit {
  cents: number;
  /** 金额前面的一段文字，用于判断收支。 */
  before: string;
}

export function extractAmount(text: string): AmountHit | null {
  const flat = text.replace(/\s+/g, " ");
  for (const re of AMOUNT_PATTERNS) {
    re.lastIndex = 0;
    for (let m = re.exec(flat); m; m = re.exec(flat)) {
      const before = flat.slice(Math.max(0, m.index - 24), m.index + m[0].length - m[1].length);
      if (NOT_AMOUNT.test(before)) continue;
      const cents = parseAmount(m[1].replace(/,/g, ""));
      if (cents !== null) return { cents, before };
    }
  }
  return null;
}

const MERCHANT_PATTERNS = [
  /(?:商户|商家|收款方|交易对方)(?:名称)?\s*[:：]\s*([^\s,，。;；]{1,30})/,
  /在\s*([^\s,，。;；]{2,30}?)\s*(?:消费|支付|付款)/,
  /(?:商品|商品名称|项目)\s*[:：]\s*([^\n,，。;；]{1,30})/,
];

export function extractMerchant(text: string): string {
  const flat = text.replace(/\s+/g, " ");
  for (const re of MERCHANT_PATTERNS) {
    const m = re.exec(flat);
    if (m) return m[1].trim();
  }
  return "";
}

const EXPENSE_HINTS: [string, RegExp][] = [
  ["餐饮", /(餐|饭|面馆|美团外卖|饿了么|咖啡|星巴克|瑞幸|麦当劳|肯德基|奶茶|喜茶|食品)/i],
  ["交通", /(滴滴|地铁|公交|加油|石化|石油|高铁|12306|铁路|航空|机票|打车|停车|ETC|高德)/i],
  ["居住", /(电费|水费|燃气|物业|房租|宽带|电力|自来水)/],
  ["娱乐", /(电影|影城|游戏|Steam|Netflix|音乐|视频|会员|爱奇艺|腾讯视频|优酷|网易云)/i],
  ["医疗", /(医院|药房|药店|诊所|医疗)/],
  ["学习", /(书店|图书|课程|教育|培训|得到|知乎)/],
  ["购物", /(京东|淘宝|天猫|拼多多|Apple|App Store|Amazon|亚马逊|超市|商场|便利店|盒马|山姆)/i],
];
const INCOME_HINTS: [string, RegExp][] = [
  ["工资", /(工资|薪资|薪酬|代发)/],
  ["红包", /红包/],
  ["理财", /(利息|收益|理财|分红|基金)/],
  ["奖金", /奖金/],
];

export function guessCategory(kind: Kind, haystack: string, fallback: string): string {
  for (const [cat, re] of kind === "income" ? INCOME_HINTS : EXPENSE_HINTS) {
    if (re.test(haystack)) return cat;
  }
  return CATEGORIES[kind].includes(fallback) ? fallback : "其他";
}

export function localDate(iso: string, fallback: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return fallback;
  const d = new Date(t);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 按发件人猜账户 id；账户不存在时由调用方回落到默认账户。 */
export function guessAccountId(from: string, ruleId: string): string {
  const f = from.toLowerCase();
  if (f.includes("alipay")) return "acc-alipay";
  if (f.includes("tenpay") || f.includes("wechat") || f.includes("weixin")) return "acc-wechat";
  if (ruleId === "bank") return "acc-credit";
  return DEFAULT_ACCOUNT_ID;
}

export function mailKey(account: MailAccount, mail: MailLike): string {
  return `${account.user.trim().toLowerCase()}|${account.mailbox}|${mail.uidValidity}|${mail.uid}`;
}

/** 一封邮件 → 待确认账目；不匹配规则或找不到金额时返回 null。 */
export function parseMail(mail: MailLike, rules: readonly MailRule[], account: MailAccount, today: string): Candidate | null {
  const rule = matchRule(mail, rules);
  if (!rule) return null;
  const hit = extractAmount(mail.subject) ?? extractAmount(mail.text);
  if (!hit) return null;
  let kind: Kind;
  if (rule.kind !== "auto") kind = rule.kind;
  else if (INCOME_WORDS.test(hit.before) && !EXPENSE_WORDS.test(hit.before.slice(-8))) kind = "income";
  else kind = "expense";
  const merchant = extractMerchant(mail.text) || extractMerchant(mail.subject);
  const haystack = `${merchant} ${mail.subject} ${mail.from} ${mail.text.slice(0, 2000)}`;
  const note = (merchant || mail.subject.trim()).slice(0, 30);
  return {
    key: mailKey(account, mail),
    kind,
    cents: hit.cents,
    category: guessCategory(kind, haystack, rule.category),
    note,
    date: localDate(mail.date, today),
    from: mail.from,
    subject: mail.subject,
    rule: rule.name,
    accountId: guessAccountId(mail.from, rule.id),
  };
}

export function candidateToEntry(c: Candidate, id: string, now: number, accountIds?: ReadonlySet<string>): Entry {
  const accountId = !accountIds || accountIds.has(c.accountId) ? c.accountId : DEFAULT_ACCOUNT_ID;
  return { id, kind: c.kind, cents: c.cents, category: c.category, note: c.note, date: c.date, createdAt: now, source: c.key, accountId, tags: [] };
}
