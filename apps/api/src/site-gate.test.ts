import assert from "node:assert/strict";
import test from "node:test";
import { customerApiPath } from "./customer-path.ts";

test("a customer checkout and the shop key stay open", () => {
  assert.equal(customerApiPath("/api/public/pay/abc"), true);
  assert.equal(customerApiPath("/api/public/pay/abc/proof"), true);
  assert.equal(customerApiPath("/api/public/bills/1"), true);
  assert.equal(customerApiPath("/api/public/links/shop"), true);
  assert.equal(customerApiPath("/api/public/site"), true);
  assert.equal(customerApiPath("/api/v1/checkouts"), true);
  assert.equal(customerApiPath("/api/v1/checkouts/abc"), true);
  assert.equal(customerApiPath("/api/checkout-v2"), true);
  assert.equal(customerApiPath("/api/verify-payment"), true);
  assert.equal(customerApiPath("/api/handset/notice"), true);
  assert.equal(customerApiPath("/api/security/turnstile"), true);
  assert.equal(customerApiPath("/api/portal/bkash"), true);
  assert.equal(customerApiPath("/api/portal/bkash/wants"), true);
});

test("the desk, the homepage data, and sign-in are not a customer payment", () => {
  assert.equal(customerApiPath("/api/desk/summary"), false);
  assert.equal(customerApiPath("/api/desk/settings"), false);
  assert.equal(customerApiPath("/api/auth/login"), false);
  assert.equal(customerApiPath("/api/auth/me"), false);
  assert.equal(customerApiPath("/api/health"), false);
  assert.equal(customerApiPath("/api/network/gate"), false);
  assert.equal(customerApiPath("/api/desk/backups"), false);
});
