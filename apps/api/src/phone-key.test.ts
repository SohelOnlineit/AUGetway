import assert from "node:assert/strict";
import test from "node:test";
import { hashPhoneKey, newPhoneKey, normalizePhoneKey, phoneKeyHashes, storedPhoneKeyHash } from "./phone-key.ts";

test("a new phone key has no letters that look alike", () => {
  for (let round = 0; round < 200; round += 1) {
    const key = newPhoneKey();
    assert.match(key, /^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}$/);
    assert.equal(key.trim().length >= 16, true);
  }
  assert.notEqual(newPhoneKey(), newPhoneKey());
});

test("a new key matches however it is typed or copied", () => {
  const key = "7K2QX-M9P4D-WT3RN-8HJ6C";
  const stored = storedPhoneKeyHash(key);
  for (const typed of [key, "7k2qx m9p4d wt3rn 8hj6c", "7K2QXM9P4DWT3RN8HJ6C", ` ${key}. `, `"${key}"`]) {
    assert.equal(phoneKeyHashes(typed).includes(stored), true, typed);
  }
  // O for 0 and I or L for 1 are read the same.
  assert.equal(normalizePhoneKey("O1-IL"), "0111");
  assert.equal(phoneKeyHashes("7K2QX-M9P4D-WT3RN-8HJ6X").includes(stored), false);
});

test("an older key still matches exactly, with a copied period dropped", () => {
  const old = "hJ-i-nuUbsoeRoq-FZlO7Zm_";
  const stored = hashPhoneKey(old);
  assert.equal(phoneKeyHashes(old).includes(stored), true);
  assert.equal(phoneKeyHashes(`${old}.`).includes(stored), true);
  assert.equal(phoneKeyHashes(` ${old} `).includes(stored), true);
  // Case still matters for an older key.
  assert.equal(phoneKeyHashes(old.toLowerCase()).includes(stored), false);
});
