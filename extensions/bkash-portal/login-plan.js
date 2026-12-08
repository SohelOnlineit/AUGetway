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

/**
 * Reads the bKash Log In button. The background sends this function into the bKash page as text,
 * so it must only use its two arguments (the page's document and window).
 * bKash turns Log In off with the disabled attribute plus the classes bg-disabled and cursor-not-allowed.
 * Only whole class names count: a Tailwind variant such as "disabled:opacity-50" sits on a working button too.
 */
function readLoginButton(doc, view) {
  function center(el) {
    const box = el.getBoundingClientRect();
    if (box.width < 20 || box.height < 12) return null;
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  }
  function text(el) {
    return String(el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
  }
  const button = [...doc.querySelectorAll("button")].find((el) => /^log\s*in$/i.test(text(el)));
  let login = null;
  if (button) {
    const spot = center(button);
    const offClasses = [...button.classList].filter((name) => /^(bg-disabled|cursor-not-allowed|disabled|is-disabled|btn-disabled)$/i.test(name));
    const ariaOff = button.getAttribute("aria-disabled") === "true";
    const off = Boolean(button.disabled) || ariaOff || offClasses.length > 0;
    const token = doc.querySelector('[name="cf-turnstile-response"]');
    const cloudflare = token ? (String(token.value || "").length > 0 ? "done" : "running") : "none";
    const why = [button.disabled ? "disabled" : "", ariaOff ? "aria-disabled" : "", ...offClasses].filter(Boolean).join(" ");
    let color = "";
    try { color = view.getComputedStyle(button).backgroundColor; } catch { color = ""; }
    login = spot ? { x: spot.x, y: spot.y, active: !off, why, cloudflare, color } : null;
  }
  const heading = [...doc.querySelectorAll("h1,h2,h3,p,span,div")].find((el) => /^welcome to bkash$/i.test(text(el)));
  const blank = heading ? center(heading) : { x: 90, y: 170 };
  return { blank, login };
}

if (typeof module !== "undefined" && module.exports) module.exports = { loginPlan, cloudflareState, readLoginButton };
