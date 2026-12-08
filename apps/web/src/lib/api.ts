import { clearToken } from "@/lib/token";

/**
 * The website talks to the API on its own address: https://pay.uniqbd.com/api, https://pay.amarpin.com/api and so on.
 * nginx sends /api to the API on every address. That keeps one build working for every domain, needs no cross-site
 * permission, and lets the API see which address the visitor used, so it can answer with that address's brand.
 * (In local development Next.js forwards /api to the API, see next.config.ts.)
 */
export function apiBase() {
  if (typeof window !== "undefined") return `${window.location.origin}/api`;
  return process.env.INTERNAL_API_URL ? `${process.env.INTERNAL_API_URL}/api` : "http://127.0.0.1:4100/api";
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body) headers.set("Content-Type", "application/json");
  // The desk session is the HttpOnly cookie. An old token in local storage must not be sent:
  // the server rejects those long-lived tokens and would ignore the cookie.
  const response = await fetch(`${apiBase()}${path}`, { ...init, headers, cache: "no-store", credentials: "include" });
  const data = (await response.json().catch(() => ({}))) as { message?: string | string[] };
  if (!response.ok) {
    // When the server no longer accepts the desk cookie, go to the sign-in page
    // instead of leaving every screen showing "Sign in required". A slow or failed connection is not a sign-out.
    const message = Array.isArray(data.message) ? data.message.join(", ") : data.message;
    const twoFactorLock = typeof message === "string" && message.includes("two-factor");
    if (response.status === 401 && !twoFactorLock && typeof window !== "undefined" && !path.startsWith("/auth/login") && !path.startsWith("/auth/logout")) {
      clearToken();
      if (!window.location.pathname.startsWith("/au")) window.location.assign("/au");
    }
    throw new Error(message || "Request failed");
  }
  return data as T;
}
