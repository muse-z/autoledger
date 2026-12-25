// bun scripts/check-cloud-timer.mjs
import assert from "node:assert/strict";
import { mock } from "bun:test";

const timers = new Map();
globalThis.setInterval = (fn, delay) => timers.set(delay, fn);
mock.module("nsh", () => ({
  signal(value) { return Object.assign(() => value, { set(v) { value = v; } }); },
  effect() {}, untracked: fn => fn(),
  lifecycle: () => "inactive",
  Storage: { setItem: async () => {} },
}));
mock.module("mail-native", () => ({ Mail: {} }));
mock.module("cloudkit-native", () => ({ CloudKit: {} }));
let calls = 0;
mock.module("../drive.ts", () => ({
  createDrive: () => ({ active: () => true, linked: () => true, sync: async () => { calls++; } }),
}));
const { createCloudSync } = await import("../cloud.ts");
for (const platform of ["macos", "ios"]) {
  Object.defineProperty(process, "platform", { value: platform, configurable: true });
  timers.clear();
  const cloud = createCloudSync({});
  const tick = timers.get(60000);
  calls = 0;
  tick();
  assert.equal(calls, 0);
  cloud.enabled.set(true);
  tick();
  assert.equal(calls, platform === "macos" ? 1 : 0);
  await Bun.sleep(0);
}
console.log("Inactive Mac Drive sync, disabled sync and inactive iPhone checks passed");
