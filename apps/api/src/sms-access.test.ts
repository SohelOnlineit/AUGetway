import assert from "node:assert/strict";
import test from "node:test";
import { merchantMaySendSms } from "./sms-access.ts";

test("the shop payment key can send an SMS", () => {
  assert.equal(merchantMaySendSms(["payment:checkout", "payment:verify"]), true);
  assert.equal(merchantMaySendSms(["sms:send"]), true);
});

test("a key with neither ability cannot send an SMS", () => {
  assert.equal(merchantMaySendSms(["payment:refund"]), false);
  assert.equal(merchantMaySendSms(["sms:receive"]), false);
  assert.equal(merchantMaySendSms(null), false);
  assert.equal(merchantMaySendSms("sms:send"), false);
});
