import assert from "node:assert/strict";
import test from "node:test";
import { isOfficeNetwork } from "./office-network.ts";

test("the office block can open the admin", () => {
  assert.equal(isOfficeNetwork("103.114.38.0"), true);
  assert.equal(isOfficeNetwork("103.114.38.211"), true);
  assert.equal(isOfficeNetwork("103.114.38.255"), true);
  assert.equal(isOfficeNetwork("::ffff:103.114.38.10"), true);
});

test("every other network is kept out of the admin", () => {
  assert.equal(isOfficeNetwork("103.114.37.255"), false);
  assert.equal(isOfficeNetwork("103.114.39.0"), false);
  assert.equal(isOfficeNetwork("203.0.113.10"), false);
  assert.equal(isOfficeNetwork("127.0.0.1"), false);
  assert.equal(isOfficeNetwork("103.114.38.038"), false);
  assert.equal(isOfficeNetwork("103.114.38"), false);
  assert.equal(isOfficeNetwork(""), false);
  assert.equal(isOfficeNetwork(null), false);
});
