import assert from "node:assert/strict";
import test from "node:test";
import { bodyHasRef, isCreditMessage, isDebitMessage, isPaymentSender, normalizeTrxRef, readPaidAmount, readTrxId } from "./payment-sms.ts";
import { acceptPortalPayment, portalCanonical, portalIp, portalIpAllowed, portalNoticeBody, portalNonceOk, portalSignatureOk, portalSignHex, portalTimestampOk, portalWantsCanonical, portalWirePayments, settlePortalWants, type PortalPaymentInput } from "./portal-bkash.ts";

function accept(input: PortalPaymentInput) {
  return acceptPortalPayment(input, normalizeTrxRef);
}

test("a completed bKash collection becomes a payment the desk can match", () => {
  const payment = accept({
    trxId: "TrxID 8N70O2M4RB",
    amount: "Tk 1,250.50",
    counterparty: "8801711111111",
    at: "01/12/2026 01:00",
    type: "Merchant Payment",
    status: "Completed",
  });
  assert.ok(payment);
  assert.equal(payment.trxId, "8N70O2M4RB");
  assert.equal(payment.amount, "1250.50");
  assert.equal(payment.counterparty, "01711111111");
  const body = portalNoticeBody(payment);
  assert.equal(isPaymentSender("bKash"), true);
  assert.equal(isCreditMessage(body), true);
  assert.equal(isDebitMessage(body), false);
  assert.equal(readTrxId(body), "8N70O2M4RB");
  assert.equal(readPaidAmount(body), 1250.5);
  assert.equal(bodyHasRef(body, "8N70O2M4RB"), true);
  assert.equal(body.includes("01711111111"), true);
});

test("a dashboard payment row is a credit the checkout can match", () => {
  const payment = accept({
    trxId: "DL73I75NGJ",
    amount: "৳ 1.00",
    counterparty: "0177XXXX999",
    at: "07/12/2026 03:09 PM",
    type: "Payment",
    status: "",
  });
  assert.ok(payment);
  assert.equal(payment.trxId, "DL73I75NGJ");
  assert.equal(payment.amount, "1.00");
  assert.equal(payment.counterparty, "0177XXXX999");
  const body = portalNoticeBody(payment);
  assert.equal(isCreditMessage(body), true);
  assert.equal(readTrxId(body), "DL73I75NGJ");
  assert.equal(readPaidAmount(body), 1);
  assert.equal(accept({ trxId: "DL65H9Z4NR", amount: "৳ 1,000.00", type: "Send Money" }), null);
});

test("a masked customer number is kept so the payer check can see the last digits", () => {
  const payment = accept({ trxId: "BL8A9K7M2Q", amount: "10", counterparty: "017****1111", status: "Success" });
  assert.equal(payment?.counterparty, "017****1111");
  assert.equal(portalNoticeBody(payment!).includes("from 017****1111"), true);
});

test("refunds, failed rows, and amounts that are not money are ignored", () => {
  assert.equal(accept({ trxId: "8N70O2M4RB", amount: "20.00", type: "Refund", status: "Completed" }), null);
  assert.equal(accept({ trxId: "8N70O2M4RB", amount: "20.00", type: "Payment", status: "Failed" }), null);
  assert.equal(accept({ trxId: "8N70O2M4RB", amount: "20.00", status: "Pending" }), null);
  assert.equal(accept({ trxId: "ABC", amount: "20.00" }), null);
  assert.equal(accept({ trxId: "8N70O2M4RB", amount: "0" }), null);
  assert.equal(accept({ trxId: "8N70O2M4RB", amount: "nope" }), null);
  assert.equal(accept({ trxId: "8N70O2M4RB", amount: "20.00", type: "Fee", status: "Completed" }), null);
  assert.equal(accept({ trxId: "8N70O2M4RB", amount: "20.00", type: "Send Money", status: "" }), null);
  assert.equal(accept({ trxId: "8N70O2M4RB", amount: "20.00", type: "Payment", status: "Incomplete" }), null);
});

test("a completed row is kept even when the portal uses its own type name", () => {
  const payment = accept({ trxId: "8N70O2M4RB", amount: "20.00", type: "M2M", status: "Completed" });
  assert.equal(payment?.trxId, "8N70O2M4RB");
});

test("a signature covers the payment and rejects a changed amount", () => {
  const rows = portalWirePayments([{ trxId: "8N70O2M4RB", amount: "20", counterparty: "01711111111" }]);
  const canonical = portalCanonical("1700000000000", "nonce-nonce-nonce", rows);
  const secret = "desk-secret-value";
  const sign = portalSignHex(secret, canonical);
  assert.equal(portalSignatureOk(secret, canonical, sign), true);
  assert.equal(portalSignatureOk(secret, canonical, sign.slice(0, -1) + (sign.endsWith("a") ? "b" : "a")), false);
  const changed = portalCanonical("1700000000000", "nonce-nonce-nonce", portalWirePayments([{ trxId: "8N70O2M4RB", amount: "21" }]));
  assert.equal(portalSignatureOk(secret, changed, sign), false);
  assert.equal(portalSignatureOk("other-secret", canonical, sign), false);
  assert.equal(portalTimestampOk("1700000000000", 1700000000000), true);
  assert.equal(portalTimestampOk("1700000000000", 1700000000000 + 121_000), false);
  assert.equal(portalNonceOk("nonce-nonce-nonce"), true);
  assert.equal(portalNonceOk("short"), false);
});

test("a wants request is signed separately from a payment list", () => {
  const secret = "a".repeat(32);
  const signed = portalSignHex(secret, portalWantsCanonical("1700000000000", "nonce-1"));
  assert.equal(portalSignatureOk(secret, portalWantsCanonical("1700000000000", "nonce-1"), signed), true);
  assert.equal(portalSignatureOk(secret, portalCanonical("1700000000000", "nonce-1", []), signed), false);
});

test("only a listed address may send portal payments", () => {
  assert.equal(portalIp("203.0.113.10"), "203.0.113.10");
  assert.equal(portalIp("::ffff:203.0.113.10"), "203.0.113.10");
  assert.equal(portalIp("2001:db8::1"), "2001:0db8:0000:0000:0000:0000:0000:0001");
  assert.equal(portalIp("not-an-ip"), "");
  assert.equal(portalIp("203.0.113.10/24"), "");
  assert.equal(portalIpAllowed("::ffff:203.0.113.10", ["203.0.113.10"]), true);
  assert.equal(portalIpAllowed("198.51.100.4", ["203.0.113.10"]), false);
  assert.equal(portalIpAllowed("203.0.113.10", []), false);
  assert.equal(portalIpAllowed("103.114.38.10", []), true);
  assert.equal(portalIpAllowed("::ffff:103.114.38.211", []), true);
  assert.equal(portalIpAllowed("103.114.39.1", []), false);
  assert.equal(portalIpAllowed("203.0.113.10", ["203.0.113.0/24"]), true);
  assert.equal(portalIpAllowed("203.0.114.10", ["203.0.113.0/24"]), false);
});

test("a row with no type is kept when it is not a failed status", () => {
  const payment = accept({ trxId: "8N70O2M4RB", amount: "20" });
  assert.equal(payment?.amount, "20.00");
  assert.equal(payment?.counterparty, "");
});

test("a wrong id sent before the right one stops waiting once the order is paid, and bKash logs out", () => {
  // The customer first sent WRONG11111, five minutes later the right id; the order was paid with the right one.
  const rows = [{ trxId: "WRONG11111", checkoutId: "order-1" }];
  const settled = settlePortalWants(rows, [], [{ id: "order-1", status: "paid" }]);
  assert.deepEqual(settled.drop, ["WRONG11111"]);
  assert.equal(settled.logout, true);
});

test("an id the order was paid with is finished and logs out, as before", () => {
  const settled = settlePortalWants([{ trxId: "RIGHT22222", checkoutId: null }], ["RIGHT22222"], []);
  assert.deepEqual(settled.drop, ["RIGHT22222"]);
  assert.equal(settled.logout, true);
});

test("an order that is still waiting keeps its id, and nothing logs out", () => {
  const settled = settlePortalWants([{ trxId: "WAIT333333", checkoutId: "order-2" }], [], [{ id: "order-2", status: "waiting" }]);
  assert.deepEqual(settled.drop, []);
  assert.equal(settled.logout, false);
});

test("an order sent for manual review keeps its id, so a late payment can still be seen", () => {
  const settled = settlePortalWants([{ trxId: "PEND444444", checkoutId: "order-3" }], [], [{ id: "order-3", status: "pending" }]);
  assert.deepEqual(settled.drop, []);
  assert.equal(settled.logout, false);
});

test("an expired or failed order drops its id without a logout, and other customers' ids stay", () => {
  const rows = [
    { trxId: "OLD5555555", checkoutId: "order-4" },
    { trxId: "BAD6666666", checkoutId: "order-5" },
    { trxId: "NEXT777777", checkoutId: "order-6" },
  ];
  const orders = [
    { id: "order-4", status: "expired" },
    { id: "order-5", status: "failed" },
    { id: "order-6", status: "waiting" },
  ];
  const settled = settlePortalWants(rows, [], orders);
  assert.deepEqual(settled.drop, ["OLD5555555", "BAD6666666"]);
  assert.equal(settled.logout, false);
});

test("ids saved before orders were linked (no order) still work by the paid id alone", () => {
  const settled = settlePortalWants([{ trxId: "LEGACY8888", checkoutId: null }], [], []);
  assert.deepEqual(settled, { drop: [], logout: false });
});
