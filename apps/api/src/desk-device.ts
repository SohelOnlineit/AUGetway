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

/** The payment app names itself this way. The name is not a secret: anyone can send the same User-Agent. */
export function isPaymentApp(userAgent: string | undefined): boolean {
  return typeof userAgent === "string" && /^\s*AU-Getway\//i.test(userAgent);
}

/**
 * A User-Agent never makes a request the phone. The Android app is the client that cannot show Turnstile.
 * It skips the widget only with a key the desk created. See maySkipTurnstile.
 */
export function wantsHandset(_secFetchSite: string | undefined, _client: string | undefined, _userAgent?: string): boolean {
  return false;
}

/** A presented key is long enough to be one the desk created. Shorter text is not a key. */
export function phoneKeyPresented(deviceKey: string | undefined): boolean {
  return (deviceKey ?? "").trim().length >= 16;
}

/**
 * Turnstile is skipped only when the server has accepted a desk-issued phone key.
 * keyAccepted is true only after that key's hash matches a handset on this desk.
 */
export function maySkipTurnstile(deviceKey: string | undefined, keyAccepted: boolean): boolean {
  return phoneKeyPresented(deviceKey) && keyAccepted;
}
