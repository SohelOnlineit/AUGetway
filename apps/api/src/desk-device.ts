/**
 * The phone app and the website used to share one kind of sign-in token. A stolen website token could then
 * pretend to be the phone and send a fake payment message. Tokens say which one they are. A token from before
 * that mark is told apart by how long it lasts: the phone asked for 5 years, the website for 7 days.
 */
export function tokenDevice(payload: { device?: string; exp?: number; iat?: number }): "desk" | "handset" {
  if (payload.device === "handset" || payload.device === "desk") return payload.device;
  const life = (payload.exp ?? 0) - (payload.iat ?? 0);
  return life > 30 * 24 * 60 * 60 ? "handset" : "desk";
}

/** The payment app names itself this way. A browser is not allowed to change its User-Agent, so the website cannot pretend to be the phone. */
export function isPaymentApp(userAgent: string | undefined): boolean {
  return typeof userAgent === "string" && /^\s*AU-Getway\//i.test(userAgent);
}

export function wantsHandset(_secFetchSite: string | undefined, client: string | undefined, userAgent?: string): boolean {
  if (client === "desk") return false;
  // Only the installed app skips the browser check. A missing Sec-Fetch-Site used to be enough,
  // which let a script sign in without the Cloudflare widget.
  if (isPaymentApp(userAgent)) return true;
  return false;
}
