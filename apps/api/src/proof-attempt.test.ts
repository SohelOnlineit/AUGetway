import assert from "node:assert/strict";
import test from "node:test";
import { attemptsLeft, portalLookAllowed, unmatchedAttempt } from "./proof-attempt.ts";

test("a transaction id that does not match can be submitted on the third try", () => {
  assert.equal(unmatchedAttempt(1), "retry");
  assert.equal(unmatchedAttempt(2), "retry");
  assert.equal(unmatchedAttempt(3), "pending");
  assert.equal(attemptsLeft(1), 2);
  assert.equal(attemptsLeft(2), 1);
  assert.equal(attemptsLeft(3), 0);
});

test("only an order's first three unmatched ids wake the bKash portal", () => {
  assert.equal(portalLookAllowed(1), true);
  assert.equal(portalLookAllowed(2), true);
  assert.equal(portalLookAllowed(3), true, "the third id, which makes the order pending, still gets its look");
  assert.equal(portalLookAllowed(4), false, "a fourth id on the pending order does not refresh or sign in bKash");
  assert.equal(portalLookAllowed(25), false);
});
