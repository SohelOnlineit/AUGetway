import assert from "node:assert/strict";
import test from "node:test";
import { toPoisha } from "./amount-window.ts";
import { checkoutStillOpen, noticeConfirmsPayment, paidEqualsPrice, trxAlreadyUsed } from "./payment-rules.ts";

test("an amount one poisha off is not the checkout price", () => {
  assert.equal(paidEqualsPrice(toPoisha(100), toPoisha(100)), true);
  assert.equal(paidEqualsPrice(toPoisha(99.99), toPoisha(100)), false);
  assert.equal(paidEqualsPrice(toPoisha(100.01), toPoisha(100)), false);
});

test("an expired checkout is not matched", () => {
  const now = new Date("2026-12-08T12:00:00.000Z");
  assert.equal(checkoutStillOpen("waiting", new Date("2026-12-08T12:00:01.000Z"), now), true);
  assert.equal(checkoutStillOpen("pending", new Date("2026-12-08T12:00:00.000Z"), now), false);
  assert.equal(checkoutStillOpen("waiting", new Date("2026-12-08T11:59:59.000Z"), now), false);
  assert.equal(checkoutStillOpen("paid", new Date("2026-12-08T13:00:00.000Z"), now), false);
});

test("a received payment message confirms only the same id, the same amount, and an official sender", () => {
  const price = toPoisha(100);
  const match = { officialSender: true, portal: false, amountPoisha: price, trx: "8N70O2M4RB" };
  assert.equal(noticeConfirmsPayment(match, "8N70O2M4RB", price), true);
  assert.equal(noticeConfirmsPayment(match, "8n70o2m4rb", price), true);
  assert.equal(noticeConfirmsPayment({ ...match, officialSender: false, portal: true }, "8N70O2M4RB", price), true);
  assert.equal(noticeConfirmsPayment({ ...match, officialSender: false }, "8N70O2M4RB", price), false);
  assert.equal(noticeConfirmsPayment({ ...match, amountPoisha: toPoisha(99.99) }, "8N70O2M4RB", price), false);
  assert.equal(noticeConfirmsPayment({ ...match, trx: "OTHER1234" }, "8N70O2M4RB", price), false);
});

test("the same transaction id is rejected the second time", () => {
  assert.equal(trxAlreadyUsed(["8N70O2M4RB"], "8N70O2M4RB"), true);
  assert.equal(trxAlreadyUsed(["8n70o2m4rb"], "8N70O2M4RB"), true);
  assert.equal(trxAlreadyUsed(["8N70O2M4RB"], "OTHER123"), false);
  assert.equal(trxAlreadyUsed([], "8N70O2M4RB"), false);
});
