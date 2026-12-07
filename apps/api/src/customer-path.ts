/** Paths a customer, a shop server, or the payment phone may call from any network. */
export function customerApiPath(path: string) {
  const bare = (path.split("?")[0] ?? "").replace(/\/+$/, "") || "/";
  if (bare.startsWith("/api/public/")) return true;
  if (bare.startsWith("/api/handset/")) return true;
  if (bare === "/api/portal/bkash" || bare.startsWith("/api/portal/bkash/")) return true;
  if (bare === "/api/checkout-v2" || bare === "/api/verify-payment") return true;
  if (bare === "/api/v1/checkouts" || bare.startsWith("/api/v1/checkouts/")) return true;
  if (bare === "/api/sms/status" || bare === "/api/sms/send") return true;
  if (bare === "/api/security/turnstile") return true;
  return false;
}
