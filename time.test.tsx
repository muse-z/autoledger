import { expect, open, test } from "nsh/test";
import { review, timeInText, transactionTime } from "./ai";
import {
  BOOK_KEY,
  decodeBook,
  detectChannel,
  emptyBook,
  type Entry,
  entryTime,
  entryWhen,
  fromCsv,
  isTime,
  sortEntries,
  timeString,
  toCsv,
  todayString,
} from "./ledger";
import { candidateToEntry, defaultSettings, type MailLike } from "./mail";

const today = todayString();
const E = (id: string, over: Partial<Entry> = {}): Entry => ({ id, kind: "expense", cents: 1000, category: "餐饮", note: id, date: today, createdAt: 1, accountId: "acc-cash", tags: [], ...over });
const savedBook = (app: { storage(): Record<string, string> }) => JSON.parse(app.storage()[BOOK_KEY]);

test("a time is HH:MM or HH:MM:SS on a 24-hour clock", () => {
  for (const ok of ["00:00", "23:59:59", "14:32:05", "09:05"]) expect(isTime(ok)).toBe(true);
  for (const bad of ["24:00", "9:05", "14:60", "14:32:5", "14:32:05.1", "", "下午两点"]) expect(isTime(bad)).toBe(false);
});

test("the payment source comes from the words of the transaction", () => {
  expect(detectChannel("财付通-微信支付-便利店")).toBe("wechat");
  expect(detectChannel("支付宝-饿了么")).toBe("alipay");
  expect(detectChannel("银联云闪付消费")).toBe("unionpay");
  expect(detectChannel("POS 消费 18.90 元")).toBe("other");
  // 交易自己的那句话优先于邮件里别处的字眼
  expect(detectChannel("支付宝-商户", "本行支持微信支付")).toBe("alipay");
  expect(detectChannel("快捷支付", "财付通-微信支付")).toBe("wechat");
});

test("entries of one day sort by their time, and old entries without a time keep working", () => {
  const list = sortEntries([E("morning", { time: "08:10:00", createdAt: 30 }), E("night", { time: "22:05:09", createdAt: 10 }), E("noon", { time: "12:00", createdAt: 20 })]);
  expect(list.map((e) => e.id)).toEqual(["night", "noon", "morning"]);
  // 没有时刻的老数据：按记录先后
  expect(sortEntries([E("a", { createdAt: 5 }), E("b", { createdAt: 9 })]).map((e) => e.id)).toEqual(["b", "a"]);
  // 手动记的老数据：记账那一刻就是它的时刻；邮件导入的不猜
  const at = new Date();
  expect(entryTime(E("manual", { createdAt: at.getTime() }))).toBe(timeString(at));
  expect(entryTime(E("mailed", { createdAt: at.getTime(), source: "me@qq.com|INBOX|7|1" }))).toBe("");
  expect(entryTime(E("legacy", { createdAt: at.getTime(), source: "legacy:1" }))).toBe(timeString(at));
  expect(entryTime(E("backdated", { createdAt: at.getTime(), date: "2020-01-01" }))).toBe("");
  expect(entryWhen(E("x", { time: "14:32:05" }))).toBe(`${today} 14:32:05`);
  expect(entryWhen(E("y", { createdAt: 1 }))).toBe(today);
});

test("time and payment source survive saving, and bad values are dropped", () => {
  const raw = JSON.stringify({ ...emptyBook(), entries: [E("ok", { time: "14:32:05", channel: "wechat" }), { ...E("bad"), time: "25:00", channel: "bitcoin" }] });
  const b = decodeBook(raw, null);
  expect(b.entries[0]).toMatchObject({ time: "14:32:05", channel: "wechat" });
  expect(b.entries[1].time).toBe(undefined);
  expect(b.entries[1].channel).toBe(undefined);
});

test("CSV export carries time and payment source, and import reads them back", () => {
  const book = emptyBook();
  const csv = toCsv([E("a", { time: "14:32:05", channel: "alipay", note: "午饭" }), E("b", { note: "没有时间" })], book.accounts);
  expect(csv.split("\n")[0]).toBe("日期,类型,金额,分类,账户,转入账户,备注,标签,时间,支付来源");
  let n = 0;
  const back = fromCsv(csv, book, () => `id${++n}`, 5);
  expect(back.entries.find((e) => e.note === "午饭")).toMatchObject({ time: "14:32:05", channel: "alipay" });
  expect(back.entries.find((e) => e.note === "没有时间")?.time).toBe(undefined);
  // 没有这两列的旧 CSV 照常导入
  const old = fromCsv(`日期,类型,金额,分类,账户,转入账户,备注,标签\n${today},支出,10.00,餐饮,现金,,旧文件,\n`, book, () => `old${++n}`, 5);
  expect(old.entries.length).toBe(1);
  expect(old.entries[0].time).toBe(undefined);
});

const settings = defaultSettings();
const mail = (over: Partial<MailLike>): MailLike => ({ uid: 1, uidValidity: 7, from: "bank@cmbchina.com", subject: "消费提醒", date: "", text: "", ...over });
const tx = { kind: "expense", cents: 1890, currency: "CNY", accountId: "acc-credit", date: "2026-01-01", category: "餐饮", merchant: "咖啡店", evidence: "快捷支付18.90元", ambiguities: [] };
const reviewOne = (m: MailLike, over: object = {}) => {
  const book = emptyBook();
  return review(JSON.stringify({ transactions: [{ ...tx, ...over }] }), m, settings, settings.rules[0], book.accounts, book.categories, "2026-12-31")[0];
};

test("a mail's transaction time must be written in the mail", () => {
  expect(timeInText("14:32:05", "您于14:32:05消费")).toBe(true);
  expect(timeInText("14:32", "交易时间 14:32:05")).toBe(true);
  expect(timeInText("14:32:00", "于14时32分消费")).toBe(true);
  expect(timeInText("09:05", "上午9点05分支付")).toBe(true);
  expect(timeInText("14:32:05", "消费18.90元")).toBe(false);

  const body = "您尾号1234的信用卡于2026年01月01日14:32:05通过财付通-微信支付快捷支付18.90元";
  const c = reviewOne(mail({ text: body }), { time: "14:32:05" });
  expect(c).toMatchObject({ time: "14:32:05", channel: "wechat", date: "2026-01-01" });
  expect(candidateToEntry(c, "id", 9)).toMatchObject({ time: "14:32:05", channel: "wechat" });
  // 模型给了原文里没有的时刻：不采用
  expect(reviewOne(mail({ text: body }), { time: "09:10:11" }).time).toBe(undefined);
});

test("with no time in the mail, the sending time is used only when sent on the transaction's day", () => {
  const sent = new Date(2026, 0, 1, 21, 7, 9);
  const sameDay = mail({ text: "支付宝快捷支付18.90元", date: sent.toISOString() });
  expect(transactionTime("", "2026-01-01", sameDay)).toBe("21:07:09");
  expect(reviewOne(sameDay, { time: "" })).toMatchObject({ time: "21:07:09", channel: "alipay" });
  // 隔天才发的账单邮件：发送时间不是交易时间
  expect(transactionTime("", "2025-12-31", sameDay)).toBe(undefined);
  // 邮件没有日期：没有时刻；什么来源都没提到：其他
  const bare = reviewOne(mail({ text: "快捷支付18.90元" }), {});
  expect(bare.time).toBe(undefined);
  expect(bare.channel).toBe("other");
});

test("recording by hand stamps the current time, and the time and payment source can be set and edited", async () => {
  const app = await open("./App.tsx", { platform: "ios" });
  await app.press("id:fab-add");
  expect(isTime(app.value("id:time") ?? "")).toBe(true);
  await app.type("id:amount", "18.9");
  await app.clear("id:time");
  await app.type("id:time", "7点");
  await app.press("id:save");
  await app.waitFor("时间格式应为 HH:MM:SS，也可以留空");
  await app.clear("id:time");
  await app.type("id:time", "14:32:05");
  await app.press("id:channel-wechat");
  await app.press("id:save");
  await app.waitFor("14:32:05 · 微信");
  const saved = savedBook(app).entries[0];
  expect(saved).toMatchObject({ cents: 1890, time: "14:32:05", channel: "wechat" });

  // 改时间、取消来源
  await app.press(`id:entry-${saved.id}`);
  expect(app.value("id:time")).toBe("14:32:05");
  await app.clear("id:time");
  await app.type("id:time", "08:00");
  await app.press("id:channel-wechat");
  await app.press("id:save");
  await app.waitFor("08:00");
  const edited = savedBook(app).entries[0];
  expect(edited.time).toBe("08:00");
  expect(edited.channel).toBe(undefined);
});

test("the Mac table shows the time and the payment source, and the amount still fits", async () => {
  const entries = [E("with", { time: "14:32:05", channel: "alipay", note: "有时间", cents: 123456 }), E("without", { note: "没时间" })];
  const app = await open("./App.tsx", { platform: "macos", width: 1320, height: 820, storage: { [BOOK_KEY]: JSON.stringify({ ...emptyBook(), entries }) } });
  await app.press("id:nav-home");
  await app.waitFor("有时间");
  expect(app.texts()).toContain("时间");
  expect(app.texts()).toContain("账户 · 来源");
  expect(app.texts()).toContain("14:32:05");
  expect(app.texts()).toContain("现金 · 支付宝");
  // 金额一栏没有被新加的列挤出表格
  const row = app.layout("id:entry-with")!, amount = app.layout("-1,234.56")!;
  expect(amount.x + amount.width <= row.x + row.width).toBe(true);
  expect(amount.clipped).toBe(false);
});
