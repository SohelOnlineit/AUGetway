import { createHash } from "node:crypto";
import type { Request, Response } from "express";

export function tokenFingerprint(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export const DESK_COOKIE = "uniqpay_desk";
export const DESK_TOKEN_SECONDS = 8 * 60 * 60;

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

function cookieSecure(request: Pick<Request, "header" | "protocol">): boolean {
  const forwarded = request.header?.("x-forwarded-proto")?.split(",")[0]?.trim();
  return forwarded === "https" || request.protocol === "https";
}

export function setDeskCookie(response: Response, request: Pick<Request, "header" | "protocol">, token: string) {
  const parts = [
    `${DESK_COOKIE}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${DESK_TOKEN_SECONDS}`,
  ];
  if (cookieSecure(request)) parts.push("Secure");
  response.appendHeader("Set-Cookie", parts.join("; "));
}

export function clearDeskCookie(response: Response) {
  response.appendHeader("Set-Cookie", `${DESK_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}
