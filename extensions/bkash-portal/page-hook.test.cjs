const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// A fake bKash page: its own list request carries a token header; the repeat must send the same request.
function fakePage(answers) {
  const posted = [];
  const sent = [];
  const listeners = [];
  const json = (data) => ({ ok: true, headers: { get: () => "application/json" }, clone() { return this; }, json: async () => data });
  const window = {
    location: { origin: "https://merchantportal.bkash.com" },
    fetch: async (url, init) => {
      sent.push({ url, init });
      return json(answers.shift() || { data: [] });
    },
    postMessage: (data) => {
      posted.push(data);
      for (const fn of listeners) fn({ source: window, origin: window.location.origin, data });
    },
    addEventListener: (type, fn) => { if (type === "message") listeners.push(fn); },
  };
  function XMLHttpRequest() {}
  XMLHttpRequest.prototype.open = function () {};
  XMLHttpRequest.prototype.send = function () {};
  XMLHttpRequest.prototype.setRequestHeader = function () {};
  const ctx = { window, XMLHttpRequest, location: { origin: window.location.origin }, URL, console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const file of ["extract.js", "page-hook.js"]) vm.runInContext(fs.readFileSync(path.join(__dirname, file), "utf8"), ctx);
  return { window: ctx.window, posted, sent };
}

const row = (trxId) => ({ trxId, amount: "500.00", transactionType: "Payment" });
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test("the list is repeated with bKash's own address, body and headers, and new rows are sent", async () => {
  const page = fakePage([{ data: [row("AAA1111111")] }, { data: [row("AAA1111111"), row("BBB2222222")] }]);
  await page.window.fetch("/api/transactions", { method: "POST", body: '{"page":1}', headers: { authorization: "Bearer t0k", "content-type": "application/json" } });
  await tick();
  page.window.postMessage({ source: "augetway-bkash-cmd", cmd: "refetch" });
  await tick();
  assert.equal(page.sent.length, 2);
  const repeat = page.sent[1];
  assert.equal(repeat.url, "https://merchantportal.bkash.com/api/transactions");
  assert.equal(repeat.init.method, "POST");
  assert.equal(repeat.init.body, '{"page":1}');
  assert.equal(repeat.init.headers.authorization, "Bearer t0k");
  assert.equal(repeat.init.credentials, "include");
  const rows = page.posted.filter((m) => m.source === "augetway-bkash").flatMap((m) => m.rows.map((r) => r.trxId));
  assert.deepEqual(rows, ["AAA1111111", "AAA1111111", "BBB2222222"]);
});

test("nothing is repeated before bKash's page has loaded a transaction list", async () => {
  const page = fakePage([]);
  page.window.postMessage({ source: "augetway-bkash-cmd", cmd: "refetch" });
  await tick();
  assert.equal(page.sent.length, 0);
  assert.ok(page.posted.some((m) => m.source === "augetway-bkash-meta" && m.refetched === false));
});
