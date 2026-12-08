const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { loginPlan, readLoginButton } = require("./login-plan.js");

test("a finished Cloudflare check clicks Log In without a refresh", () => {
  assert.deepEqual(loginPlan("success"), { action: "click", waitMs: 200 });
  assert.deepEqual(loginPlan("none"), { action: "click", waitMs: 200 });
});

test("an unfinished Cloudflare check waits and never refreshes", () => {
  assert.deepEqual(loginPlan("pending"), { action: "wait", waitMs: 1500 });
});

// The Log In button exactly as merchantportal.bkash.com/login renders it while it is off.
const BKASH_OFF = "text-lg inline-flex items-center justify-center rounded-md px-4 py-1.5 transition-colors duration-300 font-semibold select-none text-base w-full cursor-not-allowed bg-disabled text-white focus-visible:ring-2 focus-visible:ring-primary-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white text-lg";
// The same button once it is on. Tailwind "disabled:" variants stay on a working button.
const BKASH_ON = "text-lg inline-flex items-center justify-center rounded-md px-4 py-1.5 transition-colors duration-300 font-semibold select-none text-base w-full cursor-pointer bg-primary-500 hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed text-white focus-visible:ring-2 focus-visible:ring-primary-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white text-lg";

function element({ text = "", classes = "", disabled = false, attrs = {}, box = { left: 112, top: 808, width: 312, height: 40 }, bg = "rgba(0, 0, 0, 0)" }) {
  return {
    innerText: text,
    classList: classes.split(/\s+/).filter(Boolean),
    disabled,
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    getBoundingClientRect: () => box,
    bg,
  };
}

function bkashPage({ classes, disabled, bg, token, attrs }) {
  const login = element({ text: "Log In", classes, disabled, bg, attrs });
  const signUp = element({ text: "Sign Up", classes: "border border-primary-500" });
  const heading = element({ text: "Welcome to bKash", box: { left: 79, top: 434, width: 170, height: 24 } });
  const tokenInput = token === undefined ? null : { value: token };
  return {
    document: {
      querySelectorAll: (selector) => (selector === "button" ? [login, signUp] : [heading]),
      querySelector: (selector) => (selector.includes("cf-turnstile-response") ? tokenInput : null),
    },
    window: { getComputedStyle: (el) => ({ backgroundColor: el.bg }) },
  };
}

test("bKash's grey Log In (disabled, bg-disabled) is read as off, with the reason", () => {
  const page = bkashPage({ classes: BKASH_OFF, disabled: true, bg: "rgb(154, 154, 154)", token: "" });
  const { login, blank } = readLoginButton(page.document, page.window);
  assert.equal(login.active, false);
  assert.equal(login.why, "disabled cursor-not-allowed bg-disabled");
  assert.equal(login.cloudflare, "running");
  assert.deepEqual({ x: login.x, y: login.y }, { x: 268, y: 828 });
  assert.deepEqual(blank, { x: 164, y: 446 });
});

test("the pink Log In is read as on, even with Tailwind disabled: variants in its classes", () => {
  const page = bkashPage({ classes: BKASH_ON, disabled: false, bg: "rgb(226, 19, 110)", token: "0.abc123" });
  const { login } = readLoginButton(page.document, page.window);
  assert.equal(login.active, true);
  assert.equal(login.why, "");
  assert.equal(login.cloudflare, "done");
});

test("the colour alone never blocks the click: an enabled button is on", () => {
  const page = bkashPage({ classes: "w-full text-white", disabled: false, bg: "oklch(0.6 0.22 0)" });
  assert.equal(readLoginButton(page.document, page.window).login.active, true);
});

test("aria-disabled also counts as off", () => {
  const page = bkashPage({ classes: "w-full", disabled: false, attrs: { "aria-disabled": "true" } });
  const { login } = readLoginButton(page.document, page.window);
  assert.equal(login.active, false);
  assert.equal(login.why, "aria-disabled");
});

test("a page without Log In reports no button", () => {
  const page = bkashPage({ classes: BKASH_ON });
  page.document.querySelectorAll = (selector) => (selector === "button" ? [] : []);
  assert.equal(readLoginButton(page.document, page.window).login, null);
});

test("the function still works when it is sent into the page as text", () => {
  const page = bkashPage({ classes: BKASH_ON, disabled: false, bg: "rgb(226, 19, 110)", token: "0.abc" });
  const result = vm.runInNewContext(`(${readLoginButton.toString()})(document, window)`, { document: page.document, window: page.window });
  assert.equal(result.login.active, true);
  assert.equal(result.login.cloudflare, "done");
});
