const test = require("node:test");
const assert = require("node:assert/strict");
const { loginPlan } = require("./login-plan.js");

test("a finished Cloudflare check clicks Log In without a refresh", () => {
  assert.deepEqual(loginPlan("success"), { action: "click", waitMs: 200 });
  assert.deepEqual(loginPlan("none"), { action: "click", waitMs: 200 });
});

test("an unfinished Cloudflare check waits and never refreshes", () => {
  assert.deepEqual(loginPlan("pending"), { action: "wait", waitMs: 1500 });
});
