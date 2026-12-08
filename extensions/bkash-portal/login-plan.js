/** An open Cloudflare check waits. A finished one (or none) can be clicked. This never refreshes the page. */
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
  // The email and password boxes. Only their length is read, never what is typed in them.
  const fields = [...doc.querySelectorAll("input")]
    .filter((el) => /^(email|text|password)$/i.test(String(el.type || "text")))
    .map((el) => {
      const spot = center(el);
      let autofilled = false;
      try { autofilled = el.matches(":-webkit-autofill"); } catch { autofilled = false; }
      return spot ? { type: String(el.type || "text").toLowerCase(), x: spot.x, y: spot.y, length: String(el.value || "").length, autofilled } : null;
    })
    .filter(Boolean);
  const heading = [...doc.querySelectorAll("h1,h2,h3,p,span,div")].find((el) => /^welcome to bkash$/i.test(text(el)));
  const blank = heading ? center(heading) : { x: 90, y: 170 };
  return { blank, login, fields };
}

/**
 * After a refresh Chrome shows the saved email and password but gives them to the page only after a user
 * action, and the bKash form only notices a value on an input event. The background runs this as a DevTools
 * user gesture (that is the user action Chrome waits for); this then tells the form, without changing
 * what is in the boxes.
 */
function wakeLoginForm(doc, view) {
  const fields = [...doc.querySelectorAll("input")].filter((el) => /^(email|text|password)$/i.test(String(el.type || "text")));
  for (const el of fields) {
    for (const type of ["input", "change"]) el.dispatchEvent(new view.Event(type, { bubbles: true }));
    el.dispatchEvent(new view.Event("blur"));
  }
  return fields.map((el) => String(el.value || "").length);
}

/** Brings Log In to the middle of the screen, so its position is read where the mouse will click. */
function centerLoginButton(doc) {
  const button = [...doc.querySelectorAll("button")].find((el) => /^log\s*in$/i.test(String(el.innerText || el.textContent || "").replace(/\s+/g, " ").trim()));
  if (!button) return false;
  button.scrollIntoView({ block: "center", inline: "nearest" });
  return true;
}

/** Presses Log In from inside the page. Used only when the mouse click did not start the login. */
function pressLoginButton(doc) {
  const button = [...doc.querySelectorAll("button")].find((el) => /^log\s*in$/i.test(String(el.innerText || el.textContent || "").replace(/\s+/g, " ").trim()));
  if (!button || button.disabled) return false;
  button.click();
  return true;
}

/** Counts mouse presses that reach the page, so the log can say whether the extension's clicks arrive. */
function countMousePresses(view) {
  if (typeof view.__auMousePresses !== "number") {
    view.__auMousePresses = 0;
    view.addEventListener("mousedown", () => { view.__auMousePresses += 1; }, true);
  }
  return view.__auMousePresses;
}

/**
 * Presses the next logout step from inside the page: "Yes, Logout" on the confirm window if it is open,
 * otherwise the sidebar Logout. Used when the mouse click did not work. Returns the step pressed.
 */
function pressLogoutStep(doc) {
  function label(el) {
    return String(el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim();
  }
  function press(el) {
    (el.closest("button, a, [role='button'], li") || el).click();
  }
  const nodes = [...doc.querySelectorAll("button, a, [role='button'], li, span, div, p")];
  const confirm = nodes.find((el) => /^yes,?\s*log\s*out$/i.test(label(el)));
  if (confirm) {
    press(confirm);
    return "confirm";
  }
  const menus = nodes.filter((el) => /^log\s*out$/i.test(label(el)) && el.getBoundingClientRect().left < 420);
  menus.sort((a, b) => a.getBoundingClientRect().width - b.getBoundingClientRect().width);
  if (!menus[0]) return "missing";
  press(menus[0]);
  return "menu";
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { loginPlan, cloudflareState, readLoginButton, wakeLoginForm, centerLoginButton, pressLoginButton, countMousePresses, pressLogoutStep };
}
