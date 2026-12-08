import assert from "node:assert/strict";
import test from "node:test";
import { manualPaidMode } from "./manual-paid.ts";

const blank = { smsMatched: false };

test("staff cannot mark a checkout paid without a transaction id", () => {
  assert.throws(() => manualPaidMode({ isMainAdmin: false, providerRef: "", reason: "", twoFactor: "off", ...blank }), /STAFF_NEEDS_TRX/);
});

test("staff cannot mark paid with a transaction id that is not on a received payment message", () => {
  assert.throws(
    () => manualPaidMode({ isMainAdmin: false, providerRef: "8N70O2M4RB", reason: "", twoFactor: "off", smsMatched: false }),
    /STAFF_NEEDS_SMS/,
  );
});

test("a matching payment message lets staff mark paid", () => {
  assert.equal(manualPaidMode({ isMainAdmin: false, providerRef: "8N70O2M4RB", reason: "", twoFactor: "off", smsMatched: true }), "trx");
});

test("a main admin override needs a reason and a fresh two-factor code", () => {
  assert.throws(() => manualPaidMode({ isMainAdmin: true, providerRef: "", reason: "short", twoFactor: "ok", ...blank }), /REASON_REQUIRED/);
  assert.throws(() => manualPaidMode({ isMainAdmin: true, providerRef: "", reason: "Customer paid cash at the counter", twoFactor: "off", ...blank }), /TWO_FACTOR_OFF/);
  assert.throws(() => manualPaidMode({ isMainAdmin: true, providerRef: "", reason: "Customer paid cash at the counter", twoFactor: "wrong", ...blank }), /TWO_FACTOR_BAD/);
  assert.throws(() => manualPaidMode({ isMainAdmin: true, providerRef: "", reason: "Customer paid cash at the counter", twoFactor: "missing", ...blank }), /TWO_FACTOR_BAD/);
  assert.equal(
    manualPaidMode({ isMainAdmin: true, providerRef: "", reason: "Customer paid cash at the counter", twoFactor: "ok", ...blank }),
    "override",
  );
});

test("a typed id with no payment message is an admin override, not a staff payment", () => {
  assert.throws(
    () => manualPaidMode({ isMainAdmin: true, providerRef: "BANK1234", reason: "Bank transfer received at the counter", twoFactor: "off", smsMatched: false }),
    /TWO_FACTOR_OFF/,
  );
  assert.equal(
    manualPaidMode({ isMainAdmin: true, providerRef: "BANK1234", reason: "Bank transfer received at the counter", twoFactor: "ok", smsMatched: false }),
    "override",
  );
  assert.equal(
    manualPaidMode({ isMainAdmin: true, providerRef: "8N70O2M4RB", reason: "", twoFactor: "off", smsMatched: true }),
    "trx",
  );
});
