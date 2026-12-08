import assert from "node:assert/strict";
import test from "node:test";
import { isPaymentApp, maySkipTurnstile, phoneKeyPresented, tokenDevice, wantsHandset } from "./desk-device.ts";

const day = 24 * 60 * 60;

test("a token that says it is the phone is the phone", () => {
  assert.equal(tokenDevice({ device: "handset", exp: 7 * day, iat: 0 }), "handset");
});

test("a token that says it is the website is the website", () => {
  assert.equal(tokenDevice({ device: "desk", exp: 5 * 365 * day, iat: 0 }), "desk");
});

test("an older phone token lasts for years, so it is still the phone", () => {
  assert.equal(tokenDevice({ exp: 5 * 365 * day, iat: 0 }), "handset");
});

test("an older website token lasts a week, so it cannot act as the phone", () => {
  assert.equal(tokenDevice({ exp: 7 * day, iat: 0 }), "desk");
});

test("a token with no lifetime is treated as the website", () => {
  assert.equal(tokenDevice({}), "desk");
});

test("a User-Agent never makes the request the phone", () => {
  assert.equal(wantsHandset(undefined, undefined), false);
  assert.equal(wantsHandset(undefined, "handset"), false);
  assert.equal(wantsHandset(undefined, "handset", "AU-Getway/2.35"), false);
  assert.equal(wantsHandset("cross-site", "handset", "AU-Getway/2.34"), false);
  assert.equal(wantsHandset("cross-site", undefined, "AU-Getway/2.33"), false);
  assert.equal(isPaymentApp("AU-Getway/2.34"), true);
  assert.equal(isPaymentApp("Mozilla/5.0"), false);
});

test("Turnstile is skipped only after a desk-issued phone key is accepted", () => {
  const key = "desk-issued-phone-key";
  assert.equal(phoneKeyPresented("short"), false);
  assert.equal(phoneKeyPresented(key), true);
  assert.equal(maySkipTurnstile("AU-Getway/2.35", true), false);
  assert.equal(maySkipTurnstile(key, false), false);
  assert.equal(maySkipTurnstile(key, true), true);
  assert.equal(maySkipTurnstile("", true), false);
});
