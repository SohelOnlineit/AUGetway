import assert from "node:assert/strict";
import test from "node:test";
import { manualPaidMode } from "./manual-paid.ts";

test("staff cannot mark a checkout paid without a transaction id", () => {
  assert.throws(() => manualPaidMode({ isMainAdmin: false, providerRef: "", reason: "", twoFactor: "off" }), /STAFF_NEEDS_TRX/);
});

test("a transaction id is enough for staff", () => {
  assert.equal(manualPaidMode({ isMainAdmin: false, providerRef: "8N70O2M4RB", reason: "", twoFactor: "off" }), "trx");
});

test("a main admin override needs a reason and a fresh two-factor code", () => {
  assert.throws(() => manualPaidMode({ isMainAdmin: true, providerRef: "", reason: "short", twoFactor: "ok" }), /REASON_REQUIRED/);
  assert.throws(() => manualPaidMode({ isMainAdmin: true, providerRef: "", reason: "Customer paid cash at the counter", twoFactor: "off" }), /TWO_FACTOR_OFF/);
  assert.throws(() => manualPaidMode({ isMainAdmin: true, providerRef: "", reason: "Customer paid cash at the counter", twoFactor: "wrong" }), /TWO_FACTOR_BAD/);
  assert.throws(() => manualPaidMode({ isMainAdmin: true, providerRef: "", reason: "Customer paid cash at the counter", twoFactor: "missing" }), /TWO_FACTOR_BAD/);
  assert.equal(
    manualPaidMode({ isMainAdmin: true, providerRef: "", reason: "Customer paid cash at the counter", twoFactor: "ok" }),
    "override",
  );
});
