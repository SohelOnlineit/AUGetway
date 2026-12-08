const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { portalShouldReload, portalMayWake, LOGIN_AFTER_REFRESH_MS } = require("./watch.js");

test("Log In is clicked 5 seconds after the refresh, on the page and in the worker", () => {
  assert.equal(LOGIN_AFTER_REFRESH_MS, 5000);
  const page = fs.readFileSync(path.join(__dirname, "content.js"), "utf8");
  const match = /const LOGIN_AFTER_REFRESH_MS = (\d+);/.exec(page);
  assert.ok(match, "content.js keeps its own copy of the wait");
  assert.equal(Number(match[1]), LOGIN_AFTER_REFRESH_MS);
});

test("an empty list never reloads the portal", () => {
  const result = portalShouldReload({ key: "OLD@1", attempts: 1, at: 0 }, [], 10_000);
  assert.equal(result.action, "idle");
  assert.equal(result.state.key, "");
});

test("a newly submitted id reloads once, then waits", () => {
  const first = portalShouldReload(null, [{ trxId: "abc12345", at: "t1" }], 1_000);
  assert.equal(first.action, "refresh-login");
  const again = portalShouldReload(first.state, [{ trxId: "abc12345", at: "t1" }], 2_000);
  assert.equal(again.action, "wait");
  const later = portalShouldReload(again.state, [{ trxId: "abc12345", at: "t1" }], 40_000);
  assert.equal(later.action, "refresh-login");
  assert.equal(later.state.attempts, 2);
});

test("the same id stops after three looks, and a new submit starts again", () => {
  let state = { key: "ABC12345@t1", attempts: 3, at: 1_000 };
  assert.equal(portalShouldReload(state, [{ trxId: "ABC12345", at: "t1" }], 90_000).action, "idle");
  const fresh = portalShouldReload(state, [{ trxId: "ABC12345", at: "t2" }], 90_000);
  assert.equal(fresh.action, "refresh-login");
  assert.equal(fresh.state.attempts, 1);
});

test("a paid portal stays logged out until a new payment request arrives", () => {
  assert.equal(portalMayWake(true, "ABC12345", []), "rest");
  assert.equal(portalMayWake(true, "ABC12345", [{ trxId: "ABC12345", at: "t1" }]), "rest");
  assert.equal(portalMayWake(true, "ABC12345", [{ trxId: "ABC12345", at: "t9" }]), "rest");
  assert.equal(portalMayWake(true, "ABC12345", [{ trxId: "NEW98765", at: "t2" }]), "wake");
  assert.equal(portalMayWake(false, "ABC12345", []), "run");
});

test("a payment request refreshes first, including when the tab is already on login", () => {
  const first = portalShouldReload(null, [{ trxId: "abc12345", at: "t1" }], 1_000, "login");
  assert.equal(first.action, "refresh-login");
  assert.equal(portalShouldReload(first.state, [{ trxId: "abc12345", at: "t1" }], 6_000, "login").action, "wait");
  const later = portalShouldReload(first.state, [{ trxId: "abc12345", at: "t1" }], 20_000, "login");
  assert.equal(later.action, "refresh-login");
  assert.equal(later.state.attempts, 2);
});
