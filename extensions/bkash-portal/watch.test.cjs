const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { portalShouldReload, portalMayWake, LOGIN_AFTER_REFRESH_MS } = require("./watch.js");

test("Log In is clicked 8 seconds after the refresh, on the page and in the worker", () => {
  assert.equal(LOGIN_AFTER_REFRESH_MS, 8000);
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

const { logoutPlan, logoutIsDue, LOGOUT_AFTER_PAID_MS, LOGOUT_AFTER_UNPAID_MS } = require("./watch.js");
const MIN = 60 * 1000;

test("a login with no verified payment logs out 10 minutes later", () => {
  assert.equal(LOGOUT_AFTER_UNPAID_MS, 10 * MIN);
  assert.deepEqual(logoutPlan(null, "login", 1000), { at: 1000 + 10 * MIN, why: "unpaid" });
});

test("a verified payment logs out 1 minute after it was verified", () => {
  assert.equal(LOGOUT_AFTER_PAID_MS, MIN);
  const login = logoutPlan(null, "login", 0);
  assert.deepEqual(logoutPlan(login, "paid", 2 * MIN), { at: 3 * MIN, why: "paid" });
});

test("a second verified payment does not push the logout later", () => {
  const paid = logoutPlan(null, "paid", 0);
  assert.deepEqual(logoutPlan(paid, "paid", 30 * 1000), { at: MIN, why: "paid" });
});

test("a new login does not cancel a verified payment's 1-minute logout", () => {
  const paid = logoutPlan(null, "paid", 0);
  assert.deepEqual(logoutPlan(paid, "login", 20 * 1000), { at: MIN, why: "paid" });
});

test("a payment verified near the end of the 10 minutes keeps the earlier time", () => {
  const login = logoutPlan(null, "login", 0);
  assert.deepEqual(logoutPlan(login, "paid", 9.5 * MIN), { at: 10 * MIN, why: "paid" });
});

test("a new login after an unpaid one starts a fresh 10 minutes", () => {
  const first = logoutPlan(null, "login", 0);
  assert.deepEqual(logoutPlan(first, "login", 4 * MIN), { at: 14 * MIN, why: "unpaid" });
});

test("the logout is due only once its time has come", () => {
  assert.equal(logoutIsDue(null, 5), false);
  assert.equal(logoutIsDue({ at: 100, why: "paid" }, 99), false);
  assert.equal(logoutIsDue({ at: 100, why: "paid" }, 100), true);
});

const { deskCheckAllowed, DESK_CHECK_GAP_MS, REFRESH_LOGIN_GAP_MS } = require("./watch.js");

test("desk checks stay under the desk's limit of 30 a minute", () => {
  assert.ok(60000 / DESK_CHECK_GAP_MS <= 24, "at most 24 checks a minute, room left under 30");
  assert.equal(deskCheckAllowed(0, 5), true);
  assert.equal(deskCheckAllowed(1000, 1000 + DESK_CHECK_GAP_MS - 1), false);
  assert.equal(deskCheckAllowed(1000, 1000 + DESK_CHECK_GAP_MS), true);
});

test("a second customer's refresh can never cut off a running login", () => {
  assert.ok(REFRESH_LOGIN_GAP_MS >= LOGIN_AFTER_REFRESH_MS + 3000, "the gap covers the 8 second wait plus a slow page load");
});

const { logoutHeldUntil, LOGOUT_HOLD_MS } = require("./watch.js");

test("a logout due seconds after a new ID's refresh waits for that ID", () => {
  const hold = { at: 100_000, ids: ["NEWID123"] };
  const wants = [{ trxId: "newid123", at: "t" }];
  assert.equal(logoutHeldUntil(hold, wants, 102_000), 100_000 + LOGOUT_HOLD_MS);
  assert.ok(LOGOUT_HOLD_MS > LOGIN_AFTER_REFRESH_MS, "the hold covers the 8 second wait before Log In");
});

test("the hold counts from the Log In after the refresh, so the list is read before the logout", () => {
  const hold = { at: 100_000, loginAt: 125_000, ids: ["NEWID123"] };
  const wants = [{ trxId: "NEWID123" }];
  assert.equal(logoutHeldUntil(hold, wants, 140_000), 125_000 + LOGOUT_HOLD_MS);
  assert.equal(logoutHeldUntil(hold, wants, 125_000 + LOGOUT_HOLD_MS), 0, "a wrong ID does not hold bKash for ever");
});

test("the hold ends as soon as the new ID is verified", () => {
  const hold = { at: 100_000, loginAt: 110_000, ids: ["NEWID123"] };
  assert.equal(logoutHeldUntil(hold, [], 115_000), 0);
  assert.equal(logoutHeldUntil(hold, [{ trxId: "OLDWRONG1" }], 115_000), 0, "an older waiting ID does not hold it");
});

test("with no answer from the desk the hold still runs out on time", () => {
  const hold = { at: 100_000, ids: ["NEWID123"] };
  assert.equal(logoutHeldUntil(hold, null, 110_000), 100_000 + LOGOUT_HOLD_MS);
  assert.equal(logoutHeldUntil(hold, null, 100_000 + LOGOUT_HOLD_MS), 0);
});

test("no refresh, or a Log In long after the refresh, gives no extra wait", () => {
  assert.equal(logoutHeldUntil(null, [{ trxId: "A1B2C3D4" }], 1_000), 0);
  assert.equal(logoutHeldUntil({ at: 0, ids: ["A1B2C3D4"] }, [{ trxId: "A1B2C3D4" }], 1_000), 0);
  const late = { at: 100_000, loginAt: 300_000, ids: ["NEWID123"] };
  assert.equal(logoutHeldUntil(late, [{ trxId: "NEWID123" }], 310_000), 0);
});

test("a verified payment no longer logs bKash out after 1 minute", () => {
  const { LOGOUT_ON_PAID } = require("./watch.js");
  assert.equal(LOGOUT_ON_PAID, false);
  const bg = fs.readFileSync(path.join(__dirname, "background.js"), "utf8");
  assert.equal((bg.match(/planLogout\("paid"\)/g) || []).length, 1, "only the switched-off branch plans a paid logout");
  assert.match(bg, /if \(LOGOUT_ON_PAID\) \{\n    await planLogout\("paid"\)/);
});
