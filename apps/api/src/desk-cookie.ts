import { createHash } from "node:crypto";
import type { Request, Response } from "express";
import { cookieIsSecure, deskCookieAttributes } from "./desk-rules";

export function tokenFingerprint(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export const DESK_COOKIE = "uniqpay_desk";
/**
 * A website sign-in lasts 10 years (owner's request, 2026-12-20). It still ends on Sign out, a password change,
 * or a JWT_SECRET change. Browsers keep a cookie at most about 400 days, but every desk page load renews it
 * (see /auth/me), so it lasts as long as the desk is opened at least once in that time.
 */
export const DESK_TOKEN_SECONDS = 3650 * 24 * 60 * 60;

export function readCookie(header: string | undefined, name: string): string {
  const parts = (header ?? "").split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return "";
    }
  }
  return "";
}

function cookieRequest(request: Pick<Request, "header" | "protocol" | "socket">) {
  return cookieIsSecure({
    peer: request.socket?.remoteAddress || "",
    forwardedProto: request.header?.("x-forwarded-proto") || "",
    protocol: request.protocol || "",
    production: process.env.NODE_ENV === "production",
  });
}

export function setDeskCookie(response: Response, request: Pick<Request, "header" | "protocol" | "socket">, token: string) {
  const secure = cookieRequest(request);
  response.appendHeader("Set-Cookie", `${DESK_COOKIE}=${encodeURIComponent(token)}; ${deskCookieAttributes(secure)}; Max-Age=${DESK_TOKEN_SECONDS}`);
}

export function clearDeskCookie(response: Response, request: Pick<Request, "header" | "protocol" | "socket">) {
  const secure = cookieRequest(request);
  response.appendHeader("Set-Cookie", `${DESK_COOKIE}=; ${deskCookieAttributes(secure)}; Max-Age=0`);
}
