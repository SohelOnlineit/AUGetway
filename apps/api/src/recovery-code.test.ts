import assert from "node:assert/strict";
import test from "node:test";
import { hashRecoveryCode, newRecoveryCodes, normalizeRecoveryCode } from "./recovery-code.ts";

test("a recovery code is stored as a hash and a dash does not change it", () => {
  const [first] = newRecoveryCodes(1);
  assert.equal(first.plain.length, 10);
  assert.equal(first.hash, hashRecoveryCode(first.plain));
  assert.notEqual(first.hash, first.plain);
  const shown = `${first.plain.slice(0, 5)}-${first.plain.slice(5)}`;
  assert.equal(hashRecoveryCode(shown), first.hash);
  assert.equal(normalizeRecoveryCode(shown), first.plain);
});

test("eight recovery codes are different", () => {
  const codes = newRecoveryCodes();
  assert.equal(codes.length, 8);
  assert.equal(new Set(codes.map((item) => item.plain)).size, 8);
  assert.equal(new Set(codes.map((item) => item.hash)).size, 8);
});
