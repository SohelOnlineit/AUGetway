/** Collapse dot segments so /api/public/../desk is not treated as a customer payment. */
export function requestPath(raw: string) {
  const cut = (raw.split("?")[0] ?? "").split("#")[0] ?? "";
  let decoded = cut;
  for (let pass = 0; pass < 2; pass += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      return "/blocked";
    }
  }
  if (decoded.includes("\\") || decoded.includes("\0")) return "/blocked";
  const parts: string[] = [];
  for (const part of decoded.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/** Paths a customer, a shop server, or the payment phone may call from any network. */
export function customerApiPath(path: string) {
  const bare = requestPath(path).replace(/\/+$/, "") || "/";
  if (bare.startsWith("/api/public/")) return true;
  if (bare.startsWith("/api/handset/")) return true;
  if (bare === "/api/portal/bkash" || bare.startsWith("/api/portal/bkash/")) return true;
  if (bare === "/api/checkout-v2" || bare === "/api/verify-payment") return true;
  if (bare === "/api/v1/checkouts" || bare.startsWith("/api/v1/checkouts/")) return true;
  if (bare === "/api/sms/status" || bare === "/api/sms/send") return true;
  if (bare === "/api/security/turnstile") return true;
  return false;
}
