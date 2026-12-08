const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { loginPlan, readLoginButton, wakeLoginForm, centerLoginButton, pressLoginButton, countMousePresses, pressLogoutStep } = require("./login-plan.js");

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

// An input box. "events" records what the page was told; the value is never changed by the code under test.
function input({ type, value = "", autofilled = false, box }) {
  const events = [];
  return {
    type,
    value,
    events,
    matches: (selector) => selector === ":-webkit-autofill" && autofilled,
    dispatchEvent: (event) => events.push(event.type),
    getBoundingClientRect: () => box,
  };
}

function bkashPage({ classes, disabled, bg, token, attrs, fields }) {
  const login = element({ text: "Log In", classes, disabled, bg, attrs });
  login.clicks = 0;
  login.click = () => { login.clicks += 1; };
  login.scrolled = null;
  login.scrollIntoView = (how) => { login.scrolled = how; };
  const signUp = element({ text: "Sign Up", classes: "border border-primary-500" });
  const heading = element({ text: "Welcome to bKash", box: { left: 79, top: 434, width: 170, height: 24 } });
  const tokenInput = token === undefined ? null : { value: token };
  const boxes = fields || [
    input({ type: "email", value: "", autofilled: true, box: { left: 112, top: 560, width: 312, height: 44 } }),
    input({ type: "password", value: "", autofilled: true, box: { left: 112, top: 660, width: 312, height: 44 } }),
    input({ type: "hidden", value: token || "", box: { left: 0, top: 0, width: 0, height: 0 } }),
  ];
  return {
    login,
    boxes,
    document: {
      querySelectorAll: (selector) => (selector === "button" ? [login, signUp] : selector === "input" ? boxes : [heading]),
      querySelector: (selector) => (selector.includes("cf-turnstile-response") ? tokenInput : null),
    },
    window: { getComputedStyle: (el) => ({ backgroundColor: el.bg }), Event: class { constructor(type, init) { this.type = type; this.init = init; } } },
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

test("the email and password boxes are found with their place, length and autofill, never their text", () => {
  const page = bkashPage({ classes: BKASH_OFF, disabled: true, token: "0.abc" });
  page.boxes[0].value = "shop@example.com";
  const { fields } = readLoginButton(page.document, page.window);
  assert.deepEqual(fields, [
    { type: "email", x: 268, y: 582, length: 16, autofilled: true },
    { type: "password", x: 268, y: 682, length: 0, autofilled: true },
  ]);
  assert.equal(JSON.stringify(fields).includes("shop@example.com"), false);
});

test("waking the form tells it about both boxes and leaves what is in them alone", () => {
  const page = bkashPage({ classes: BKASH_OFF, disabled: true, token: "0.abc" });
  page.boxes[0].value = "shop@example.com";
  page.boxes[1].value = "x".repeat(8);
  const lengths = vm.runInNewContext(`(${wakeLoginForm.toString()})(document, window)`, { document: page.document, window: page.window });
  assert.deepEqual([...lengths], [16, 8]);
  assert.deepEqual(page.boxes[0].events, ["input", "change", "blur"]);
  assert.deepEqual(page.boxes[1].events, ["input", "change", "blur"]);
  assert.deepEqual(page.boxes[2].events, [], "the hidden Cloudflare box is not touched");
  assert.equal(page.boxes[0].value, "shop@example.com");
  assert.equal(page.boxes[1].value, "x".repeat(8));
});

test("Log In is brought to the middle of the screen before the click", () => {
  const page = bkashPage({ classes: BKASH_ON, disabled: false });
  assert.equal(vm.runInNewContext(`(${centerLoginButton.toString()})(document)`, { document: page.document }), true);
  assert.deepEqual(JSON.parse(JSON.stringify(page.login.scrolled)), { block: "center", inline: "nearest" });
});

test("the page press works only on a Log In that is on", () => {
  const on = bkashPage({ classes: BKASH_ON, disabled: false });
  assert.equal(vm.runInNewContext(`(${pressLoginButton.toString()})(document)`, { document: on.document }), true);
  assert.equal(on.login.clicks, 1);
  const off = bkashPage({ classes: BKASH_OFF, disabled: true });
  assert.equal(pressLoginButton(off.document), false);
  assert.equal(off.login.clicks, 0);
});

test("mouse presses that reach the page are counted, with one listener however often it runs", () => {
  const listeners = [];
  const view = { addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }) };
  const count = (v) => vm.runInNewContext(`(${countMousePresses.toString()})(window)`, { window: v });
  assert.equal(count(view), 0);
  assert.equal(count(view), 0);
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].type, "mousedown");
  assert.equal(listeners[0].capture, true);
  listeners[0].fn();
  listeners[0].fn();
  assert.equal(count(view), 2);
});

function logoutNode(text, left = 20, width = 120) {
  const node = { innerText: text, clicks: 0, getAttribute: () => null, getBoundingClientRect: () => ({ left, width }) };
  node.closest = () => null;
  node.click = () => { node.clicks += 1; };
  return node;
}

test("the page logout press opens the sidebar Logout, then presses Yes, Logout", () => {
  const menu = logoutNode("Logout");
  const far = logoutNode("Logout", 900, 60);
  const doc = { querySelectorAll: () => [logoutNode("Dashboard"), far, menu] };
  assert.equal(vm.runInNewContext(`(${pressLogoutStep.toString()})(document)`, { document: doc }), "menu");
  assert.equal(menu.clicks, 1);
  assert.equal(far.clicks, 0, "a Logout on the right side of the page is not the sidebar one");
  const yes = logoutNode("Yes, Logout", 500);
  const confirmDoc = { querySelectorAll: () => [menu, yes] };
  assert.equal(pressLogoutStep(confirmDoc), "confirm");
  assert.equal(yes.clicks, 1);
  assert.equal(pressLogoutStep({ querySelectorAll: () => [logoutNode("Dashboard")] }), "missing");
});
