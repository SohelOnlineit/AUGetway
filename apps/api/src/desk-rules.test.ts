import assert from "node:assert/strict";
import test from "node:test";
import { tokenDevice } from "./desk-device.ts";
import { cookieIsSecure, deskCookieAttributes, deskCookieIgnored, deskSessionLifetimeOk, deskWriteAllowed, handsetMayCall, mainAdminMayUseDesk, phoneSignInMarker, phoneTokenBinding, withoutCookie } from "./desk-rules.ts";

const hour = 60 * 60;
const year = 365 * 24 * hour;

test("a desk token lasts up to 10 years, and a longer one is rejected", () => {
  assert.equal(deskSessionLifetimeOk("desk", 3650 * 24 * hour, 0), true);
  assert.equal(deskSessionLifetimeOk("desk", 20 * year, 0), false);
  assert.equal(deskSessionLifetimeOk("desk", 8 * hour, 0), true);
  assert.equal(deskSessionLifetimeOk("desk", 0, 0), false);
});

test("a ten-year phone token stays on the phone routes and a too-long desk token dies", () => {
  const phone = tokenDevice({ device: "handset", exp: 10 * year, iat: 0 });
  assert.equal(phone, "handset");
  assert.equal(handsetMayCall(phone, "/api/desk/settings"), false);
  assert.equal(handsetMayCall(phone, "/api/handset/notice"), true);
  const unmarked = tokenDevice({ exp: 10 * year, iat: 0 });
  assert.equal(handsetMayCall(unmarked, "/api/desk/checkouts"), false);
  const oldDesk = tokenDevice({ device: "desk", exp: 20 * year, iat: 0 });
  assert.equal(deskSessionLifetimeOk(oldDesk, 20 * year, 0), false);
});

test("a phone token cannot open the desk API", () => {
  assert.equal(handsetMayCall("handset", "/api/handset/notice"), true);
  assert.equal(handsetMayCall("handset", "/api/handset/pulse"), true);
  assert.equal(handsetMayCall("handset", "/api/desk/checkouts"), false);
  assert.equal(handsetMayCall("handset", "/api/desk/handsets"), false);
  assert.equal(handsetMayCall("handset", "/api/desk/checkouts/abc/confirm"), false);
  assert.equal(handsetMayCall("handset", "/api/handset/../desk/checkouts"), false);
  assert.equal(handsetMayCall("desk", "/api/desk/checkouts"), true);
  assert.equal(deskSessionLifetimeOk("handset", 10 * year, 0), true);
});

test("the desk cookie is Strict and Secure on the live site", () => {
  assert.match(deskCookieAttributes(true), /SameSite=Strict/);
  assert.match(deskCookieAttributes(true), /HttpOnly/);
  assert.match(deskCookieAttributes(true), /Secure/);
  assert.equal(deskCookieAttributes(false).includes("Secure"), false);
  assert.equal(cookieIsSecure({ peer: "203.0.113.8", forwardedProto: "https", protocol: "http", production: false }), false);
  assert.equal(cookieIsSecure({ peer: "127.0.0.1", forwardedProto: "https", protocol: "http", production: false }), true);
  assert.equal(cookieIsSecure({ peer: "127.0.0.1", forwardedProto: "http", protocol: "http", production: true }), true);
});

test("a desk cookie write must come from this site", () => {
  const base = { method: "POST", hasDeskCookie: true, host: "pay.uniqbd.com" };
  assert.equal(deskWriteAllowed({ ...base, origin: "https://pay.uniqbd.com" }), true);
  assert.equal(deskWriteAllowed({ ...base, origin: "https://evil.example" }), false);
  assert.equal(deskWriteAllowed({ ...base, origin: undefined, referer: undefined }), false);
  assert.equal(deskWriteAllowed({ ...base, hasDeskCookie: false, origin: "https://evil.example" }), true);
  assert.equal(deskWriteAllowed({ method: "GET", hasDeskCookie: true, origin: "https://evil.example", host: "pay.uniqbd.com" }), true);
  assert.equal(deskWriteAllowed({ method: "POST", hasDeskCookie: true, origin: "http://127.0.0.1:3100", host: "127.0.0.1:4100", forwardedHost: "127.0.0.1:3100" }), true);
});

test("an old desk cookie on a phone write is dropped, not refused", () => {
  const phone = { method: "POST", hasDeskCookie: true };
  assert.equal(deskCookieIgnored(phone), true);
  assert.equal(deskCookieIgnored({ ...phone, origin: "", referer: "  " }), true);
  assert.equal(deskCookieIgnored({ ...phone, origin: "null" }), false);
  assert.equal(deskCookieIgnored({ ...phone, origin: "https://evil.example" }), false);
  assert.equal(deskCookieIgnored({ ...phone, referer: "https://pay.uniqbd.com/desk" }), false);
  assert.equal(deskCookieIgnored({ ...phone, hasDeskCookie: false }), false);
  assert.equal(deskCookieIgnored({ method: "GET", hasDeskCookie: true }), false);
  assert.equal(withoutCookie("a=1; uniqpay_desk=xyz; b=2", "uniqpay_desk"), "a=1; b=2");
  assert.equal(withoutCookie("uniqpay_desk=xyz", "uniqpay_desk"), undefined);
  assert.equal(withoutCookie(undefined, "uniqpay_desk"), undefined);
});

test("a new phone sign-in replaces the old token instead of being thrown out", () => {
  const now = 1_800_000_000_500;
  const marker = phoneSignInMarker(now);
  const second = Math.floor(now / 1000);
  // The token signed right after the sign-in binds, even within the same second.
  assert.equal(phoneTokenBinding(marker, "new", second), "bind");
  // The phone's earlier token is refused.
  assert.equal(phoneTokenBinding(marker, "old", second - 1), "refuse");
  // Once bound, the same token keeps working and another token does not.
  assert.equal(phoneTokenBinding("new", "new", second), "ok");
  assert.equal(phoneTokenBinding("new", "old", second), "refuse");
  assert.equal(phoneTokenBinding("", "new", second), "bind");
  assert.equal(phoneTokenBinding("revoked:nope", "new", second), "refuse");
});

test("the main admin cannot use the desk until two-factor is on", () => {
  const locked = { device: "desk" as const, mainAdmin: true, twoFactorOn: false, emergencyOff: false, path: "/api/desk/checkouts/abc/confirm" };
  assert.equal(mainAdminMayUseDesk(locked), false);
  assert.equal(mainAdminMayUseDesk({ ...locked, path: "/api/auth/2fa/setup" }), true);
  assert.equal(mainAdminMayUseDesk({ ...locked, path: "/api/auth/me" }), true);
  assert.equal(mainAdminMayUseDesk({ ...locked, path: "/api/auth/logout" }), true);
  assert.equal(mainAdminMayUseDesk({ ...locked, twoFactorOn: true }), true);
  assert.equal(mainAdminMayUseDesk({ ...locked, mainAdmin: false }), true);
  assert.equal(mainAdminMayUseDesk({ ...locked, device: "handset", path: "/api/handset/notice" }), true);
  assert.equal(mainAdminMayUseDesk({ ...locked, emergencyOff: true }), true);
});

test("staff must turn two-factor on only when the desk setting says so", () => {
  const staff = { device: "desk" as const, mainAdmin: false, staffToo: true, twoFactorOn: false, emergencyOff: false, path: "/api/desk/checkouts" };
  assert.equal(mainAdminMayUseDesk(staff), false);
  assert.equal(mainAdminMayUseDesk({ ...staff, path: "/api/auth/2fa/setup" }), true);
  assert.equal(mainAdminMayUseDesk({ ...staff, twoFactorOn: true }), true);
  assert.equal(mainAdminMayUseDesk({ ...staff, staffToo: false }), true);
});
