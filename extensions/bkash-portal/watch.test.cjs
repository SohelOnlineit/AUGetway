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

test("an empty list never refreshes the portal", () => {
  const result = portalShouldReload({ key: "OLD@1", at: 0 }, [], 10_000);
  assert.equal(result.action, "idle");
  assert.equal(result.state.key, "OLD@1");
});

test("a submitted transaction ID gets exactly one refresh, never a second", () => {
  const want = [{ trxId: "abc12345", at: "t1" }];
  const first = portalShouldReload(null, want, 1_000);
  assert.equal(first.action, "refresh-login");
  let state = first.state;
  for (const now of [2_000, 6_000, 20_000, 60_000, 600_000]) {
    const next = portalShouldReload(state, want, now);
    assert.equal(next.action, "idle", `no second refresh at ${now}ms`);
    state = next.state;
  }
});

test("the same ID submitted again is a new submit and gets one refresh", () => {
  const state = { key: "ABC12345@t1", at: 1_000 };
  assert.equal(portalShouldReload(state, [{ trxId: "ABC12345", at: "t1" }], 90_000).action, "idle");
  const again = portalShouldReload(state, [{ trxId: "ABC12345", at: "t2" }], 90_000);
  assert.equal(again.action, "refresh-login");
  assert.equal(portalShouldReload(again.state, [{ trxId: "ABC12345", at: "t2" }], 200_000).action, "idle");
});

test("a second customer's ID gets its own one refresh, after the running login", () => {
  const first = portalShouldReload(null, [{ trxId: "AAA11111", at: "t1" }], 1_000);
  const both = [{ trxId: "AAA11111", at: "t1" }, { trxId: "BBB22222", at: "t2" }];
  assert.equal(portalShouldReload(first.state, both, 6_000).action, "wait");
  const second = portalShouldReload(first.state, both, 17_000);
  assert.equal(second.action, "refresh-login");
  assert.deepEqual(second.fresh, ["BBB22222@t2"]);
  assert.equal(portalShouldReload(second.state, both, 60_000).action, "idle");
});

test("a paid portal stays logged out until a new payment request arrives", () => {
  assert.equal(portalMayWake(true, "ABC12345", []), "rest");
  assert.equal(portalMayWake(true, "ABC12345", [{ trxId: "ABC12345", at: "t1" }]), "rest");
  assert.equal(portalMayWake(true, "ABC12345", [{ trxId: "ABC12345", at: "t9" }]), "rest");
  assert.equal(portalMayWake(true, "ABC12345", [{ trxId: "NEW98765", at: "t2" }]), "wake");
  assert.equal(portalMayWake(false, "ABC12345", []), "run");
});

test("a watch saved by an older version does not refresh an ID it already handled", () => {
  const old = { key: "ABC12345@t1", attempts: 3, at: 1_000 };
  assert.equal(portalShouldReload(old, [{ trxId: "ABC12345", at: "t1" }], 90_000).action, "idle");
});
