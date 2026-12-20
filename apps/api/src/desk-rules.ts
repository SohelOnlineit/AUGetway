// A desk sign-in lasts 10 years (owner's request, 2026-12-20). One day of slack for rounding.
const DESK_MAX_LIFE_SECONDS = 3651 * 24 * 60 * 60;

const SETUP_PATHS = ["/api/auth/me", "/auth/me", "/api/auth/logout", "/auth/logout", "/api/auth/2fa/setup", "/auth/2fa/setup", "/api/auth/2fa/enable", "/auth/2fa/enable"];

function hostName(value: string | undefined): string {
  const raw = (value ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
  if (!raw) return "";
  try {
    if (raw.includes("://")) return new URL(raw).hostname;
  } catch {
    return "";
  }
  if (raw.startsWith("[")) {
    const end = raw.indexOf("]");
    return end > 1 ? raw.slice(1, end) : "";
  }
  return raw.split(":")[0] ?? "";
}

/** A desk token lasts at most 10 years. A phone token is not a desk session. */
export function deskSessionLifetimeOk(device: "desk" | "handset", exp?: number, iat?: number): boolean {
  if (device !== "desk") return true;
  const life = (exp ?? 0) - (iat ?? 0);
  return life > 0 && life <= DESK_MAX_LIFE_SECONDS;
}

/** A phone token may call only the phone routes. /api/desk/handsets is the desk, not the phone. */
export function handsetMayCall(device: "desk" | "handset", path: string): boolean {
  if (device !== "handset") return true;
  const clean = (path.split("?")[0] ?? "").replace(/\/+$/, "");
  if (clean.includes("..") || clean.includes("\\")) return false;
  return clean === "/api/handset" || clean.startsWith("/api/handset/") || clean === "/handset" || clean.startsWith("/handset/");
}

/**
 * The main admin must have two-factor turned on before the desk opens.
 * Setup, the account read, and logout stay available so it can be turned on.
 * The phone app is not this check. TWO_FACTOR_OFF=1 is the lost-phone switch.
 */
export function mainAdminMayUseDesk(input: {
  device: "desk" | "handset";
  mainAdmin: boolean;
  /** Staff must turn two-factor on when the desk setting says so. */
  staffToo?: boolean;
  twoFactorOn: boolean;
  emergencyOff: boolean;
  path: string;
}): boolean {
  const must = input.mainAdmin || input.staffToo === true;
  if (input.device !== "desk" || !must || input.twoFactorOn || input.emergencyOff) return true;
  const path = (input.path.split("?")[0] ?? "").replace(/\/+$/, "") || "/";
  return SETUP_PATHS.some((item) => path === item);
}

/** Production is always HTTPS at nginx. Elsewhere, trust X-Forwarded-Proto only from this machine. */
export function cookieIsSecure(input: { peer: string; forwardedProto: string; protocol: string; production: boolean }): boolean {
  if (input.production) return true;
  if (input.protocol === "https") return true;
  const peer = input.peer.trim().toLowerCase().replace(/^::ffff:/, "");
  const loopback = peer === "127.0.0.1" || peer === "::1";
  const forwarded = input.forwardedProto.split(",")[0]?.trim().toLowerCase();
  return loopback && forwarded === "https";
}

export function deskCookieAttributes(secure: boolean): string {
  const parts = ["HttpOnly", "SameSite=Strict", "Path=/"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

/**
 * A browser that already has the desk cookie must send the cookie from this site.
 * Requests with no desk cookie (the phone bearer, a shop key) are not this check.
 */
export function deskWriteAllowed(input: {
  method: string;
  hasDeskCookie: boolean;
  origin?: string;
  referer?: string;
  host?: string;
  forwardedHost?: string;
}): boolean {
  const method = input.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;
  if (!input.hasDeskCookie) return true;
  const source = hostName(input.origin) || hostName(input.referer);
  if (!source) return false;
  const names = [hostName(input.host), hostName(input.forwardedHost)].filter(Boolean);
  return names.includes(source);
}

/**
 * A write that carries the desk cookie but no Origin and no Referer did not come from a browser:
 * browsers send Origin on every POST, PUT, PATCH and DELETE (a hidden one is "null", which is not empty).
 * The Android app keeps cookies in its own jar, so an old desk cookie can ride along with its phone
 * requests. Such a request is served as if it had no cookie, and the cookie is cleared there.
 */
export function deskCookieIgnored(input: { method: string; hasDeskCookie: boolean; origin?: string; referer?: string }): boolean {
  const method = input.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  if (!input.hasDeskCookie) return false;
  return !(input.origin ?? "").trim() && !(input.referer ?? "").trim();
}

/** The Cookie header with one cookie taken out; undefined when nothing is left. */
export function withoutCookie(header: string | undefined, name: string): string | undefined {
  const kept = (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part && part.slice(0, Math.max(part.indexOf("="), 0)).trim() !== name);
  return kept.length ? kept.join("; ") : undefined;
}

/**
 * A phone keeps one sign-in. Its row holds the fingerprint of the token it uses, or "revoked:<ms>"
 * after a sign-out: then the first token issued later binds, and older ones are refused.
 */
export function phoneTokenBinding(saved: string, credential: string, issuedAtSeconds: number): "ok" | "bind" | "refuse" {
  if (saved.startsWith("revoked:")) {
    const revokedAt = Number(saved.slice("revoked:".length));
    return Number.isFinite(revokedAt) && issuedAtSeconds * 1000 > revokedAt ? "bind" : "refuse";
  }
  if (!saved) return "bind";
  return saved === credential ? "ok" : "refuse";
}

/**
 * Written when a phone signs in with the password and its phone key. A token issued in this second
 * or later binds; the phone's earlier token is refused. A JWT's iat is whole seconds, hence the rounding.
 */
export function phoneSignInMarker(nowMs: number): string {
  return `revoked:${Math.floor(nowMs / 1000) * 1000 - 1}`;
}
