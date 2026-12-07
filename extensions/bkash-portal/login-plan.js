/** The login page is never refreshed. A finished check can be clicked. An open check just waits. */
function loginPlan(state) {
  if (state === "pending") return { action: "wait", waitMs: 1500 };
  return { action: "click", waitMs: 200 };
}

function cloudflareState(doc) {
  const root = doc && doc.querySelector ? doc : null;
  if (!root) return "none";
  const text = root.body && root.body.innerText ? root.body.innerText : "";
  if (/success!/i.test(text)) return "success";
  const widget = root.querySelector('iframe[src*="cloudflare"], iframe[src*="turnstile"], .cf-turnstile, [name*="cf-turnstile"]');
  if (widget || /cloudflare/i.test(text)) return "pending";
  return "none";
}

if (typeof module !== "undefined" && module.exports) module.exports = { loginPlan, cloudflareState };
