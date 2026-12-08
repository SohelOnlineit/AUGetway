const DESK_MAX_LIFE_SECONDS = 12 * 60 * 60;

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

/** A desk cookie lasts at most 12 hours. A phone token is not a desk session. */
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
