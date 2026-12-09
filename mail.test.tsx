import { expect, open, test } from "nsh/test";
import { BOOK_KEY } from "./ledger";
import {
  defaultRules,
  defaultSettings,
  extractAmount,
  MAIL_SETTINGS_KEY,
  type MailLike,
  matchRule,
  parseMail,
  serverSenders,
  sinceDate,
  splitList,
} from "./mail";

const account = defaultSettings().account;
const mail = (over: Partial<MailLike>): MailLike => ({
  uid: 1,
  uidValidity: 7,
  from: "",
  subject: "",
  date: "2026-12-01T12:00:00+08:00",
  text: "",
  ...over,
});

const bankMail = mail({
  uid: 101,
  from: "招商银行信用卡 <ccsvc@message.cmbchina.com>",
  subject: "每日信用管家",
  text: "尊敬的客户：您尾号1234的信用卡可用额度人民币50,000.00元。12月01日12:00在星巴克咖啡消费人民币38.50元。",
});
const refundMail = mail({
  uid: 102,
  from: "招商银行信用卡 <ccsvc@message.cmbchina.com>",
  subject: "交易提醒",
  text: "您尾号1234的信用卡12月02日退款入账人民币99.00元，商户：京东商城。",
});
const appleMail = mail({
  uid: 103,
  from: "Apple <no_reply@email.apple.com>",
  subject: "您的 Apple 收据",
  text: "订单号 MXYZ  iCloud+ 50GB  合计 ¥6.00",
});
const newsletter = mail({ uid: 104, from: "news@example.com", subject: "本周优惠", text: "全场 5 折，仅需 ¥99.00" });

test("extracts the transaction amount, skipping credit limits", () => {
  expect(extractAmount(bankMail.text)?.cents).toBe(3850);
  expect(extractAmount("合计 ¥6.00")?.cents).toBe(600);
  expect(extractAmount("Total: $12.99")?.cents).toBe(1299);
  expect(extractAmount("支付 128 元")?.cents).toBe(12800);
  expect(extractAmount("支付 128.00 元")?.cents).toBe(12800);
  expect(extractAmount("没有金额")).toBe(null);
});

test("matches rules by sender and keyword", () => {
  const rules = defaultRules();
  expect(matchRule(bankMail, rules)?.id).toBe("bank");
  expect(matchRule(appleMail, rules)?.id).toBe("shop");
  expect(matchRule(newsletter, rules)).toBe(null);
  const disabled = rules.map((r) => ({ ...r, enabled: r.id !== "bank" }));
  expect(matchRule(bankMail, disabled)).toBe(null);
});

test("parses a bank alert into an expense with merchant and category", () => {
  const c = parseMail(bankMail, defaultRules(), account, "2026-12-02");
  expect(c).toMatchObject({ kind: "expense", cents: 3850, category: "餐饮", note: "星巴克咖啡", date: "2026-12-01" });
});

test("treats a refund as income", () => {
  const c = parseMail(refundMail, defaultRules(), account, "2026-12-02");
  expect(c).toMatchObject({ kind: "income", cents: 9900, note: "京东商城" });
});

test("parses a receipt with the rule's fixed kind", () => {
  const c = parseMail(appleMail, defaultRules(), account, "2026-12-02");
  expect(c).toMatchObject({ kind: "expense", cents: 600, category: "购物" });
});

test("only filters by sender on the server when every rule names senders", () => {
  expect(serverSenders(defaultRules())).toContain("cmbchina.com");
  const withKeywordOnly = [...defaultRules(), { ...defaultRules()[0], id: "k", senders: [] }];
  expect(serverSenders(withKeywordOnly)).toEqual([]);
});

test("helpers", () => {
  expect(splitList("a, b，c；d")).toEqual(["a", "b", "c", "d"]);
  expect(sinceDate(1, new Date(2026, 11, 2))).toBe("1-Dec-2026");
});

const configured = { ...defaultSettings(), account: { ...account, user: "me@qq.com", password: "code" } };

test("fetches, confirms one, dismisses another and does not re-import them", async () => {
  const calls: unknown[] = [];
  const app = await open("./App.tsx", {
    storage: { [MAIL_SETTINGS_KEY]: JSON.stringify(configured) },
    modules: {
      "mail-native": {
        "Mail.fetch": (o: unknown) => {
          calls.push(o);
          return [bankMail, refundMail, appleMail, newsletter];
        },
      },
    },
  });
  await app.press("id:tab-me");
  await app.press("id:go-mail");
  await app.press("id:fetch");
  expect(app.texts()).toContain("新邮件 4 封，识别出 3 笔待确认");
  expect(calls[0]).toMatchObject({ host: "imap.qq.com", user: "me@qq.com", afterUid: 0 });

  const k = (uid: number) => `me@qq.com|INBOX|7|${uid}`;
  await app.press(`id:accept-${k(101)}`);
  await app.press(`id:dismiss-${k(103)}`);

  const entries = JSON.parse(app.storage()[BOOK_KEY]).entries;
  expect(entries.length).toBe(1);
  expect(entries[0]).toMatchObject({ cents: 3850, category: "餐饮", source: k(101), accountId: "acc-credit" });

  // 第二次拉取是增量的，并且已处理过的邮件不会再出现。
  await app.press("id:fetch");
  expect(calls[1]).toMatchObject({ afterUid: 104 });
  expect(app.texts()).toContain("新邮件 4 封，识别出 0 笔待确认");

  await app.press("id:accept-all");
  await app.press("id:back");
  await app.press("id:tab-home");
  expect(app.texts()).toContain("信用卡 · 星巴克咖啡");
  expect(app.texts()).toContain("+99.00");
});

test("auto-confirm puts recognised mail straight into the ledger", async () => {
  const app = await open("./App.tsx", {
    storage: { [MAIL_SETTINGS_KEY]: JSON.stringify({ ...configured, autoConfirm: true }) },
    modules: { "mail-native": { "Mail.fetch": () => [bankMail] } },
  });
  await app.press("id:tab-me");
  await app.press("id:go-mail");
  await app.press("id:fetch");
  expect(app.texts()).toContain("新邮件 1 封，已自动入账 1 笔");
  expect(JSON.parse(app.storage()[BOOK_KEY]).entries.length).toBe(1);
});

test("auto-fetch runs at launch", async () => {
  let n = 0;
  const app = await open("./App.tsx", {
    storage: { [MAIL_SETTINGS_KEY]: JSON.stringify({ ...configured, autoFetch: true }) },
    modules: { "mail-native": { "Mail.fetch": () => (n++, [bankMail]) } },
  });
  await app.waitUntil(() => n > 0);
  await app.press("id:tab-me");
  expect(app.texts()).toContain("1 笔待确认");
});

test("shows connection errors and asks for credentials", async () => {
  const app = await open("./App.tsx", {
    modules: {
      "mail-native": {
        "Mail.test": () => {
          throw new Error("登录失败，请检查账号和授权码（不是登录密码）");
        },
      },
    },
  });
  await app.press("id:tab-me");
  await app.press("id:go-mail");
  await app.press("id:fetch");
  expect(app.texts()).toContain("请先填写邮箱服务器、账号和授权码");
  await app.press("id:test-connection");
  expect(app.texts()).toContain("登录失败，请检查账号和授权码（不是登录密码）");
});

test("edits rules and keeps them", async () => {
  const app = await open("./App.tsx");
  await app.press("id:tab-me");
  await app.press("id:go-mail");
  await app.press("id:add-rule");
  const settings = JSON.parse(app.storage()[MAIL_SETTINGS_KEY]);
  const id = settings.rules[3].id;
  await app.type(`id:rule-senders-${id}`, "boss@corp.com, 财务");
  const after = JSON.parse(app.storage()[MAIL_SETTINGS_KEY]);
  expect(after.rules[3].senders).toEqual(["boss@corp.com", "财务"]);
});

test("edits a recognised mail before accepting it", async () => {
  const app = await open("./App.tsx", {
    storage: { [MAIL_SETTINGS_KEY]: JSON.stringify(configured) },
    modules: { "mail-native": { "Mail.fetch": () => [appleMail] } },
  });
  await app.press("id:tab-me");
  await app.press("id:go-mail");
  await app.press("id:fetch");
  await app.press("id:edit-me@qq.com|INBOX|7|103");
  expect(app.value("id:amount")).toBe("6");
  await app.press("id:cat-娱乐");
  await app.press("id:save");
  expect(app.texts()).toContain("没有待确认的账目");
  const entries = JSON.parse(app.storage()[BOOK_KEY]).entries;
  expect(entries[0]).toMatchObject({ category: "娱乐", cents: 600, source: "me@qq.com|INBOX|7|103" });
});
