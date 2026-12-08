import assert from "node:assert/strict";
import test from "node:test";
import { clientAddressFrom } from "./limits.ts";

test("nginx on loopback is trusted for X-Real-IP", () => {
  assert.equal(clientAddressFrom("127.0.0.1", "203.0.113.8", "198.51.100.1"), "203.0.113.8");
});

test("a public peer cannot spoof an office address with forwarded headers", () => {
  assert.equal(clientAddressFrom("198.51.100.9", "203.0.113.8", "203.0.113.8"), "198.51.100.9");
});

test("loopback without a forwarded address stays loopback", () => {
  assert.equal(clientAddressFrom("::ffff:127.0.0.1", "", ""), "127.0.0.1");
});

test("X-Forwarded-For is used only when nginx did not send X-Real-IP", () => {
  assert.equal(clientAddressFrom("127.0.0.1", "", "203.0.113.10, 10.0.0.1"), "203.0.113.10");
});
