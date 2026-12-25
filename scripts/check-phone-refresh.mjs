// bun scripts/check-phone-refresh.mjs
// 手机的刷新时机：每次启动刷新；回到前台或一直开着时，距上次刷新超过 5 分钟才再刷新。Mac 不受影响。
import assert from "node:assert/strict";
import { mock } from "bun:test";

let now = 1_800_000_000_000;
Date.now = () => now;
const minutes = (n) => { now += n * 60_000; };

const intervals = new Map(), timeouts = [];
globalThis.setInterval = (fn, delay) => intervals.set(delay, fn);
globalThis.setTimeout = (fn, delay) => { timeouts.push({ fn, delay }); return timeouts.length; };
globalThis.clearTimeout = (id) => { if (timeouts[id - 1]) timeouts[id - 1].fn = () => {}; };
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

let phase = "active";
const effects = [];
mock.module("nsh", () => ({
  signal(value) { return Object.assign(() => value, { set(v) { value = v; } }); },
  effect(fn) { effects.push(fn); }, untracked: (fn) => fn(),
  lifecycle: () => phase,
  Storage: { setItem: async () => {}, getItem: async (key) => (key === "ledger.cloud.v2" ? JSON.stringify({ enabled: true, lastSyncAt: 0 }) : null) },
}));
mock.module("mail-native", () => ({ Mail: {} }));
mock.module("cloudkit-native", () => ({ CloudKit: {} }));
let calls = 0;
mock.module("../drive.ts", () => ({
  createDrive: () => ({ init: async () => {}, active: () => true, linked: () => true, sync: async () => { calls++; } }),
}));
const { createCloudSync, phoneRefreshDue, PHONE_REFRESH_MS } = await import("../cloud.ts");

assert.equal(PHONE_REFRESH_MS, 5 * 60_000);
assert.equal(phoneRefreshDue(0, now), true, "never refreshed in this launch");
assert.equal(phoneRefreshDue(now - 4 * 60_000, now), false);
assert.equal(phoneRefreshDue(now - 5 * 60_000, now), false, "exactly 5 minutes is not yet over");
assert.equal(phoneRefreshDue(now - 5 * 60_000 - 1, now), true);

const store = { ready: Promise.resolve(), loaded: () => true, localRevision: () => 0, flush: async () => {} };
const launch = async (platform) => {
  Object.defineProperty(process, "platform", { value: platform, configurable: true });
  intervals.clear(); timeouts.length = 0; effects.length = 0; calls = 0; phase = "active";
  const cloud = createCloudSync(store);
  await cloud.start();
  await settle();
  const foreground = async () => { phase = "active"; for (const fn of effects) fn(); await settle(); };
  const background = () => { phase = "background"; };
  const tick = async () => { intervals.get(60000)(); await settle(); };
  return { foreground, background, tick };
};

// ---- 手机 ----
let app = await launch("ios");
assert.equal(calls, 1, "launch refreshes");
// 刷新后过几秒再读一次，接住刚下载完的文件
const recheck = timeouts.find((t) => t.delay === 8000);
assert(recheck, "a follow-up read is scheduled");
recheck.fn(); await settle();
assert.equal(calls, 2);

// 2 分钟后切出去再回来：不刷新
app.background(); minutes(2); await app.foreground();
assert.equal(calls, 2, "back within 5 minutes: no refresh");
// 一直开着，每分钟的检查也不刷新
minutes(1); await app.tick();
assert.equal(calls, 2);
// 离上次刷新超过 5 分钟回来：刷新
app.background(); minutes(3); await app.foreground();
assert.equal(calls, 3, "back after more than 5 minutes: refresh");
// 刚刷新完，马上又回来：不刷新
app.background(); await app.foreground();
assert.equal(calls, 3);
// 一直开着超过 5 分钟：到点刷新一次，只一次
for (let i = 0; i < 5; i++) { minutes(1); await app.tick(); }
assert.equal(calls, 3, "5 minutes exactly: not yet");
minutes(1); await app.tick();
assert.equal(calls, 4, "open for more than 5 minutes: refresh");
await app.tick();
assert.equal(calls, 4);
// 在后台时不刷新
app.background(); minutes(10); await app.tick();
assert.equal(calls, 4, "nothing while in the background");

// 重新启动：不管隔了多久都刷新
app = await launch("ios");
assert.equal(calls, 1, "every launch refreshes");

// ---- Mac：每次回到前台、每分钟都同步，和以前一样 ----
app = await launch("macos");
assert.equal(calls, 1);
await app.foreground();
assert.equal(calls, 2);
await app.tick();
assert.equal(calls, 3);

console.log("Phone refresh on launch, 5-minute rule in foreground and while open, and unchanged Mac timing passed");
