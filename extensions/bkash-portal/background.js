importScripts("watch.js", "login-plan.js");

const BUILTIN = [/^https:\/\/pay\.uniqbd\.com$/i, /^https:\/\/pay\.amarpin\.com$/i, /^http:\/\/127\.0\.0\.1(?::\d+)?$/i, /^http:\/\/localhost(?::\d+)?$/i];

function originOf(value) {
  const url = new URL(String(value || "").trim());
  const host = url.hostname;
  const local = host === "localhost" || host === "127.0.0.1";
  if (url.username || url.password) throw new Error("Do not put a password in the address");
  if (url.protocol === "http:" && !local) throw new Error("Use https for the desk address");
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Use an https address");
  return url.origin;
}

function parseBundle(value) {
  const match = /^bk1\.([A-Za-z0-9]{20,32})\.([A-Za-z0-9_-]{32,80})$/.exec(String(value || "").trim());
  if (!match) throw new Error("Paste the secret code from bKash Portal");
  return { keyId: match[1], secret: match[2] };
}

function wire(value, max) {
  return String(value ?? "").replace(/[\r\n]/g, "").trim().slice(0, max);
}

function wirePayments(rows) {
  return (Array.isArray(rows) ? rows : []).slice(0, 40).map((row) => ({
    trxId: wire(row?.trxId, 40),
    amount: wire(row?.amount, 20),
    counterparty: wire(row?.counterparty, 24),
    at: wire(row?.at, 40),
    type: wire(row?.type, 40),
    status: wire(row?.status, 40),
  }));
}

function canonical(ts, nonce, payments) {
  const lines = payments.map((row) => [row.trxId, row.amount, row.counterparty, row.at, row.type, row.status].join("|"));
  return `${ts}.${nonce}.${lines.join("\n")}`;
}

async function signHex(secret, text) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(text));
  return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function lockSecret() {
  if (!chrome.storage.local.setAccessLevel) return;
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
}

async function allowed(origin) {
  if (BUILTIN.some((pattern) => pattern.test(origin))) return true;
  return chrome.permissions.contains({ origins: [`${origin}/*`] });
}

async function publicState() {
  const stored = await chrome.storage.local.get(["origin", "seconds", "enabled", "status", "keyId", "secret"]);
  return {
    origin: stored.origin || "https://pay.uniqbd.com",
    seconds: stored.seconds || 30,
    enabled: stored.enabled === true,
    hasKey: Boolean(stored.keyId && stored.secret),
    status: stored.status || null,
  };
}

/** A desk call that hangs must not keep the watch loop busy forever. */
const DESK_TIMEOUT_MS = 20000;

async function postRows(rows) {
  const stored = await chrome.storage.local.get({ enabled: false, origin: "https://pay.uniqbd.com", keyId: "", secret: "" });
  if (!stored.enabled) return { ok: false, message: "Sync is off" };
  const origin = originOf(stored.origin);
  if (!stored.keyId || !stored.secret) throw new Error("Paste the secret code from bKash Portal");
  if (!(await allowed(origin))) throw new Error("Allow this extension to reach " + origin);
  const payments = wirePayments(rows);
  const ts = Date.now().toString();
  const nonce = crypto.randomUUID();
  const signature = await signHex(stored.secret, canonical(ts, nonce, payments));
  const response = await fetch(`${origin}/api/portal/bkash`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-portal-id": stored.keyId,
      "x-portal-ts": ts,
      "x-portal-nonce": nonce,
      "x-portal-sign": signature,
    },
    body: JSON.stringify({ payments }),
    signal: AbortSignal.timeout(DESK_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = Array.isArray(data.message) ? data.message.join(", ") : data.message;
    throw new Error(message || "The desk refused the payments");
  }
  await chrome.storage.local.set({
    status: {
      at: new Date().toISOString(),
      saved: data.saved ?? 0,
      duplicate: data.duplicate ?? 0,
      matched: data.matched ?? 0,
      skipped: data.skipped ?? 0,
      error: "",
    },
  });
  return data;
}

async function fetchWants() {
  const stored = await chrome.storage.local.get({ enabled: false, origin: "https://pay.uniqbd.com", keyId: "", secret: "" });
  if (!stored.enabled) return { wants: [], logout: false };
  const origin = originOf(stored.origin);
  if (!stored.keyId || !stored.secret) throw new Error("Paste the secret code from bKash Portal");
  if (!(await allowed(origin))) throw new Error("Allow this extension to reach " + origin);
  const ts = Date.now().toString();
  const nonce = crypto.randomUUID();
  const signature = await signHex(stored.secret, `${ts}.${nonce}.wants`);
  const response = await fetch(`${origin}/api/portal/bkash/wants`, {
    headers: {
      "x-portal-id": stored.keyId,
      "x-portal-ts": ts,
      "x-portal-nonce": nonce,
      "x-portal-sign": signature,
    },
    signal: AbortSignal.timeout(DESK_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = Array.isArray(data.message) ? data.message.join(", ") : data.message;
    throw new Error(message || "The desk refused the check");
  }
  return {
    wants: Array.isArray(data.wants) ? data.wants : [],
    logout: data.logout === true,
  };
}

let looking = false;

async function holdAfterPaid(rows) {
  const stored = await chrome.storage.local.get({ watch: null, restKey: "" });
  const ids = new Set(String(stored.restKey || "").split(",").filter(Boolean));
  for (const part of String(stored.watch && stored.watch.key || "").split(",")) {
    const id = part.split("@")[0];
    if (id) ids.add(id);
  }
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = String(row?.trxId || "").trim().toUpperCase();
    if (id) ids.add(id);
  }
  await chrome.storage.local.set({
    rest: true,
    restKey: [...ids].slice(-40).join(","),
    logoutAt: Date.now(),
    watch: { key: "", attempts: 0, at: 0 },
  });
}

/** bKash is signed in for a request: note it, and log out 10 minutes after this Log In. */
async function signedIn(note) {
  await noteActivity({ loginAt: Date.now(), login: note });
  // The logout hold for the last refresh now counts from this Log In, so bKash's list is read first.
  const { logoutHold } = await chrome.storage.local.get({ logoutHold: null });
  if (logoutHold && Number(logoutHold.at) > 0) {
    await chrome.storage.local.set({ logoutHold: { ...logoutHold, loginAt: Date.now() } });
  }
  await planLogout("login");
}

/**
 * A payment was verified. The 1 minute logout after a payment is off (LOGOUT_ON_PAID in watch.js),
 * so bKash stays signed in and logs out 10 minutes after the last Log In.
 */
async function paymentVerified() {
  if (LOGOUT_ON_PAID) {
    await planLogout("paid");
    await noteActivity({ step: "Payment verified. bKash logs out 1 minute later." });
    return;
  }
  await noteActivity({ step: "Payment verified. bKash stays signed in until 10 minutes after the last Log In." });
}

/** Sets when bKash is logged out (see logoutPlan in watch.js) and shows it in the popup. */
async function planLogout(event) {
  const stored = await chrome.storage.local.get({ logoutDue: null });
  const plan = logoutPlan(stored.logoutDue, event, Date.now());
  await chrome.storage.local.set({ logoutDue: plan });
  await noteActivity({ logoutPlanAt: plan.at, logoutWhy: plan.why, logoutDoneAt: 0 });
  return plan;
}

/** What the extension did last, shown in the popup so a stop can be found. */
async function noteActivity(patch) {
  try {
    const current = await chrome.storage.local.get({ activity: {} });
    await chrome.storage.local.set({ activity: { ...current.activity, ...patch } });
  } catch {
    /* The log is only for the popup. */
  }
}

function idsOf(items) {
  return [...new Set((Array.isArray(items) ? items : []).map((item) => String(item?.trxId || item || "").split("@")[0].trim().toUpperCase()).filter(Boolean))].slice(0, 5);
}

let lastDeskCheckAt = 0;

async function look() {
  if (looking || loggingOut || signingIn) return;
  // Every timer and tab asks often; the desk is asked at most once every 2.5 seconds (see watch.js).
  if (!deskCheckAllowed(lastDeskCheckAt, Date.now())) return;
  lastDeskCheckAt = Date.now();
  looking = true;
  try {
  const stored = await chrome.storage.local.get({ enabled: false, watch: null, rest: false, restKey: "", logoutAt: 0 });
  if (!stored.enabled) {
    await noteActivity({ checkAt: Date.now(), check: "off", checkError: "", step: "Send live payments is off." });
    return;
  }
  let wants = [];
  let logout = false;
  try {
    const packet = await fetchWants();
    wants = packet.wants;
    logout = packet.logout;
  } catch (error) {
    await rememberError(error);
    await noteActivity({ checkAt: Date.now(), check: "error", checkError: error instanceof Error ? error.message : "The desk did not answer" });
    // The logout time does not wait for the desk.
    await logoutIfDue();
    return;
  }
  const fresh = await chrome.storage.local.get({ rest: stored.rest === true, restKey: stored.restKey || "", watch: stored.watch, logoutAt: stored.logoutAt || 0 });
  const tabs = await chrome.tabs.query({ url: "https://merchantportal.bkash.com/*" });
  const tab = tabs.find((item) => item.active) || tabs[0];
  const mode = /\/login/i.test(tab?.url || "") ? "login" : "reload";
  await noteActivity({ checkAt: Date.now(), check: "ok", checkError: "", waiting: idsOf(wants), tab: tab?.id ? (mode === "login" ? "login page" : "signed in") : "not open" });
  if (logout) await paymentVerified();
  if (await logoutIfDue(wants)) return;
  if (logout) return;
  const gate = portalMayWake(fresh.rest === true, fresh.restKey, wants);
  if (gate === "rest") {
    await noteActivity({ step: "Logged out. Waiting for a new transaction ID." });
    if (tab?.id && mode !== "login" && Date.now() - Number(fresh.logoutAt || 0) > 20000) await signOutOfPortal(tab.id);
    return;
  }
  if (gate === "wake") {
    await chrome.storage.local.set({ rest: false, restKey: "", watch: { key: "", at: 0 } });
    fresh.watch = { key: "", at: 0 };
  }
  const latest = await chrome.storage.local.get({ rest: false, restKey: "" });
  if (latest.rest && portalMayWake(true, latest.restKey, wants) !== "wake") return;
  const decision = portalShouldReload(fresh.watch, wants, Date.now());
  if (decision.action === "idle" || decision.action === "wait") {
    await chrome.storage.local.set({ watch: decision.state });
    // Signed in and a submitted ID is still not verified: read bKash's list again, without a refresh.
    if (decision.action === "idle" && wants.length && tab?.id && mode !== "login") {
      chrome.tabs.sendMessage(tab.id, { type: "recheck" }).catch(() => {});
    }
    await noteActivity({
      step: decision.action === "wait"
        ? "A new transaction ID waits until the running login is done."
        : wants.length ? "Already refreshed once for these IDs. No more refresh." : "No transaction ID is waiting.",
    });
    return;
  }
  if (!tab?.id) {
    await rememberError(new Error("Open the bKash merchant portal and leave that tab open."));
    await noteActivity({ step: "The bKash merchant portal tab is not open." });
    return;
  }
  // Refresh once. The reloaded page waits 8 seconds, then asks for the Log In click.
  // The wait stays on the page: a service worker can be put to sleep during a timer.
  // A logout that falls due now waits until these IDs have had their Log In and list read (see watch.js).
  const holdIds = [...new Set((decision.fresh || []).map((item) => String(item).split("@")[0].trim().toUpperCase()).filter(Boolean))];
  await chrome.storage.local.set({
    watch: decision.state,
    armedLogin: Date.now(),
    logoutHold: { at: Date.now(), loginAt: 0, ids: holdIds.slice(0, 40) },
  });
  const refreshed = await reloadTab(tab.id);
  await noteActivity({
    step: refreshed ? "Refreshed once. Log In comes 8 seconds later." : "The bKash tab could not be refreshed.",
    refreshAt: Date.now(),
    refreshFor: idsOf(decision.fresh),
  });
  } finally {
    looking = false;
  }
}

/**
 * The planned logout time has come (10 minutes after the last Log In; 1 minute after a payment only if
 * LOGOUT_ON_PAID is on)
 * when nothing was verified). A failed logout is tried again 20 seconds later.
 */
function tabOnLoginUrl(url) {
  return /\/login/i.test(String(url || ""));
}

async function logoutIfDue(wants = null) {
  const stored = await chrome.storage.local.get({ logoutDue: null, logoutHold: null });
  const now = Date.now();
  if (!logoutIsDue(stored.logoutDue, now)) return false;
  // A new transaction ID was just refreshed for: wait for its Log In and list read (at most 30 seconds).
  const heldUntil = logoutHeldUntil(stored.logoutHold, wants, now);
  if (heldUntil) {
    await noteActivity({ step: `Logout waits ${Math.ceil((heldUntil - now) / 1000)}s: a new transaction ID is being checked first.` });
    return false;
  }
  const tabs = await chrome.tabs.query({ url: "https://merchantportal.bkash.com/*" });
  const tab = tabs.find((item) => item.active) || tabs[0];
  const mode = tabOnLoginUrl(tab?.url) ? "login" : "reload";
  await logOutOnTime(tab, mode, stored.logoutDue);
  return true;
}

async function logOutOnTime(tab, mode, plan) {
  const why = plan?.why === "paid" ? "payment verified" : "10 minutes after the last Log In";
  if (!tab?.id || mode === "login") {
    await chrome.storage.local.set({ logoutDue: null });
    await holdAfterPaid();
    await noteActivity({ step: "Logged out. Waiting for a new transaction ID.", logoutDoneAt: Date.now(), logoutWhy: plan?.why || "" });
    return;
  }
  await noteActivity({ step: `Logging out of bKash (${why}).` });
  const ok = await signOutOfPortal(tab.id);
  if (ok) {
    await chrome.storage.local.set({ logoutDue: null });
    await noteActivity({ logoutDoneAt: Date.now(), logoutWhy: plan?.why || "" });
  } else {
    await chrome.storage.local.set({ logoutDue: { ...plan, at: Date.now() + 20000 } });
  }
}

async function rememberError(error) {
  const current = await chrome.storage.local.get({ status: {} });
  await chrome.storage.local.set({
    status: { ...current.status, at: new Date().toISOString(), error: error instanceof Error ? error.message : "Could not send" },
  });
}

async function tellTabs() {
  const state = await publicState();
  const tabs = await chrome.tabs.query({ url: "https://merchantportal.bkash.com/*" });
  for (const tab of tabs) {
    if (!tab.id) continue;
    chrome.tabs.sendMessage(tab.id, { type: "config", enabled: state.enabled, seconds: state.seconds }).catch(() => {});
  }
}

function extensionPage(sender) {
  if (sender?.id !== chrome.runtime.id || sender.tab) return false;
  const own = chrome.runtime.getURL("");
  return !sender.url || sender.url.startsWith(own);
}

function portalTab(sender) {
  return typeof sender?.tab?.url === "string" && sender.tab.url.startsWith("https://merchantportal.bkash.com/");
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "portal-state" || message?.type === "portal-config") {
    if (message.type === "portal-state" && !extensionPage(sender)) return;
    if (message.type === "portal-config" && !portalTab(sender)) return;
    publicState().then(
      (state) => sendResponse(message.type === "portal-config" ? { enabled: state.enabled, seconds: state.seconds } : state),
      () => sendResponse({ enabled: false, seconds: 30, hasKey: false }),
    );
    return true;
  }
  if (message?.type === "portal-tick" && portalTab(sender)) {
    look();
    return;
  }
  if (message?.type === "take-armed-login" && portalTab(sender)) {
    chrome.storage.local.get({ armedLogin: 0 }).then(async (stored) => {
      const armed = Number(stored.armedLogin) > 0;
      if (armed) await chrome.storage.local.set({ armedLogin: 0 });
      sendResponse({ armed });
    }).catch(() => sendResponse({ armed: false }));
    return true;
  }
  if (message?.type === "arm-login" && portalTab(sender) && sender.tab?.id) {
    chrome.storage.local.get({ rest: false }).then((stored) => {
      if (stored.rest) return false;
      return signIntoBkash(sender.tab.id);
    }).then(
      (ok) => sendResponse({ ok: ok !== false }),
      (error) => {
        rememberError(error);
        noteActivity({ loginAt: Date.now(), login: `Log In failed: ${error instanceof Error ? error.message : "unknown"}` });
        sendResponse({ ok: false });
      },
    );
    return true;
  }
  if (message?.type === "trusted-click" && portalTab(sender) && sender.tab?.id) {
    const x = Number(message.x);
    const y = Number(message.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 4000 || y > 4000) {
      sendResponse({ ok: false });
      return;
    }
    trustedClick(sender.tab.id, x, y).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false }),
    );
    return true;
  }
  if (message?.type === "bkash-note" && portalTab(sender)) {
    rememberError(new Error(String(message.message || "bKash needs a login"))).then(() => sendResponse({ ok: true }));
    return true;
  }
  if ((message?.type === "bkash-pulse" || message?.type === "bkash-rows") && !portalTab(sender)) return;
  if (message?.type === "bkash-pulse") {
    postRows([]).then(
      () => sendResponse({ ok: true }),
      (error) => {
        rememberError(error);
        sendResponse({ ok: false, message: error instanceof Error ? error.message : "Could not reach the desk" });
      },
    );
    return true;
  }
  if (message?.type === "bkash-rows") {
    postRows(message.rows || []).then(
      (data) => {
        sendResponse({ ok: true, data });
        if (Number(data.paid ?? 0) > 0) {
          void paymentVerified();
        }
      },
      (error) => {
        rememberError(error);
        sendResponse({ ok: false, message: error instanceof Error ? error.message : "Could not send" });
      },
    );
    return true;
  }
  if (message?.type === "save-settings" && !extensionPage(sender)) return;
  if (message?.type === "save-settings") {
    saveSettings(message).then(
      () => sendResponse({ ok: true }),
      (error) => sendResponse({ ok: false, message: error instanceof Error ? error.message : "Could not save" }),
    );
    return true;
  }
  return undefined;
});

async function deliver(tabId, message) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, message);
    if (response?.ok) return true;
  } catch {
    /* The open tab has no extension script yet. */
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["extract.js", "login-plan.js", "logout.js", "content.js"] });
    const response = await chrome.tabs.sendMessage(tabId, message);
    return response?.ok === true;
  } catch (error) {
    await rememberError(error);
    return false;
  }
}

async function reloadTab(tabId) {
  try {
    await chrome.tabs.reload(tabId);
    return true;
  } catch (error) {
    await rememberError(error);
    return false;
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Every debugger call gets a time limit, so a stuck bKash tab cannot freeze the extension. */
function bounded(promise, ms, what) {
  let timer = 0;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The bKash tab did not answer (${what})`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

function tool(target, method, params) {
  return bounded(chrome.debugger.sendCommand(target, method, params), 8000, method);
}

async function attachDebugger(target) {
  try {
    await bounded(chrome.debugger.attach(target, "1.3"), 5000, "attach");
  } catch {
    try { await bounded(chrome.debugger.detach(target), 3000, "detach"); } catch { /* already closed */ }
    await bounded(chrome.debugger.attach(target, "1.3"), 5000, "attach");
  }
}

async function detachDebugger(target) {
  try { await bounded(chrome.debugger.detach(target), 3000, "detach"); } catch { /* already closed */ }
}

async function tabOnLogin(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    return /\/login/i.test(tab?.url || "");
  } catch {
    return false;
  }
}

/** After Log In is pressed, the next refresh waits a full gap, so it cannot cut off a login that is going through. */
async function holdRefreshAfterClick() {
  const stored = await chrome.storage.local.get({ watch: null });
  if (stored.watch && stored.watch.key) await chrome.storage.local.set({ watch: { ...stored.watch, at: Date.now() } });
}

// The same readLoginButton the tests check (login-plan.js), run inside the bKash page.
const LOGIN_PAGE = `(${readLoginButton.toString()})(document, window)`;

async function readLogin(target) {
  const result = await tool(target, "Runtime.evaluate", { expression: LOGIN_PAGE, returnByValue: true });
  return result?.result?.value || { email: null, password: null, login: null };
}

async function clickAt(target, x, y) {
  const point = { x, y, button: "left", clickCount: 1, pointerType: "mouse" };
  await tool(target, "Input.dispatchMouseEvent", { ...point, type: "mouseMoved" });
  await tool(target, "Input.dispatchMouseEvent", { ...point, type: "mousePressed", buttons: 1 });
  await tool(target, "Input.dispatchMouseEvent", { ...point, type: "mouseReleased", buttons: 0 });
}

async function pressKey(target, key, code, keyCode) {
  await tool(target, "Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode });
  await tool(target, "Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
}

/**
 * Runs one of the login-plan.js functions inside the bKash page.
 * With gesture, Chrome counts the run as a person using the page (DevTools "userGesture").
 */
async function runInPage(target, fn, args, gesture = false) {
  const result = await tool(target, "Runtime.evaluate", { expression: `(${fn.toString()})(${args})`, returnByValue: true, userGesture: gesture });
  return result?.result?.value;
}

/**
 * After a refresh Chrome shows the saved email and password but keeps them from the page
 * (both boxes read 0 characters) until it sees a person use the page.
 * 1. A DevTools user gesture: Chrome treats it as that person and hands the email and password over.
 * 2. Clicks into each box, End (moves the cursor, changes nothing) and Escape (closes Chrome's list).
 * 3. The form is told the boxes have values.
 * Steps 2 is skipped when this PC is known to drop the extension's mouse clicks.
 * Returns whether the mouse clicks reached the page (null when no click was sent).
 */
async function wakeForm(target, page, useMouse) {
  await runInPage(target, wakeLoginForm, "document, window", true);
  if (!useMouse) return null;
  const fields = Array.isArray(page?.fields) ? page.fields : [];
  const spots = fields.length ? fields : page?.blank ? [page.blank] : [];
  const pressesBefore = Number(await runInPage(target, countMousePresses, "window")) || 0;
  for (const spot of spots) {
    await clickAt(target, spot.x, spot.y);
    await delay(100);
  }
  if (fields.length) {
    await pressKey(target, "End", "End", 35);
    await pressKey(target, "Escape", "Escape", 27);
  }
  const pressesAfter = Number(await runInPage(target, countMousePresses, "window")) || 0;
  await runInPage(target, wakeLoginForm, "document, window", true);
  const reached = pressesAfter > pressesBefore;
  await rememberMouse(reached);
  return reached;
}

/**
 * Whether the extension's mouse clicks reach the bKash page on this PC: true, false, or null (not known yet).
 * It is remembered, so a PC where they never arrive goes straight to the page press and loses no time.
 */
async function mouseKnown() {
  const stored = await chrome.storage.local.get({ mouseWorks: null });
  return typeof stored.mouseWorks === "boolean" ? stored.mouseWorks : null;
}

async function rememberMouse(works) {
  await chrome.storage.local.set({ mouseWorks: works === true });
}

/** The order to try: the way known to work first, the other one as the fallback. */
async function pressOrder() {
  return (await mouseKnown()) === false ? ["page", "mouse"] : ["mouse", "page"];
}

/** A mouse click that also tells whether it reached the page. */
async function clickWithProbe(target, x, y) {
  const before = Number(await runInPage(target, countMousePresses, "window")) || 0;
  await clickAt(target, x, y);
  const after = Number(await runInPage(target, countMousePresses, "window")) || 0;
  const reached = after > before;
  await rememberMouse(reached);
  return reached;
}

/** Did bKash take the click? It leaves the login page, or Log In turns off while it signs in. */
async function loginStarted(tabId, target, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await delay(250);
    if (!(await tabOnLogin(tabId))) return true;
    const page = await readLogin(target).catch(() => null);
    if (page && (!page.login || !page.login.active)) return true;
  }
  return false;
}

let signingIn = false;
let loggingOut = false;

const FIND_LOGOUT = `(() => {
  function label(el) {
    return (el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").replace(/\\s+/g, " ").trim();
  }
  function spot(el) {
    const click = el.closest("button, a, [role='button'], li") || el;
    click.scrollIntoView({ block: "center", inline: "nearest" });
    const box = click.getBoundingClientRect();
    if (box.width < 8 || box.height < 8) return null;
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  }
  const nodes = [...document.querySelectorAll("button, a, [role='button'], li, span, div, p")];
  const confirm = nodes.find((el) => /^yes,?\\s*log\\s*out$/i.test(label(el)));
  if (confirm) {
    const point = spot(confirm);
    return point ? { step: "confirm", x: point.x, y: point.y } : { step: "missing" };
  }
  const menus = nodes.filter((el) => /^log\\s*out$/i.test(label(el)) && el.getBoundingClientRect().left < 420);
  menus.sort((a, b) => a.getBoundingClientRect().width - b.getBoundingClientRect().width);
  if (!menus[0]) return { step: "missing" };
  const point = spot(menus[0]);
  return point ? { step: "menu", x: point.x, y: point.y } : { step: "missing" };
})()`;

async function readLogout(target) {
  const result = await tool(target, "Runtime.evaluate", { expression: FIND_LOGOUT, returnByValue: true });
  return result?.result?.value || { step: "missing" };
}

/** Polls until bKash shows its "Yes, Logout" window, for at most ms. */
async function waitForLogoutConfirm(target, ms) {
  const until = Date.now() + ms;
  let page = await readLogout(target);
  while (page.step !== "confirm" && Date.now() < until) {
    await delay(250);
    page = await readLogout(target);
  }
  return page;
}

/** bKash went back to its login page (or shows no logout control any more). */
async function loggedOutWithin(tabId, target, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await delay(250);
    if (await tabOnLogin(tabId)) return true;
    const page = await readLogout(target).catch(() => null);
    if (page && page.step === "missing") return true;
  }
  return false;
}

/** One logout press: the mouse (only counts if it reached the page) or the page press. */
async function pressLogout(way, target) {
  if (way === "page") return (await runInPage(target, pressLogoutStep, "document", true)) !== "missing";
  const page = await readLogout(target);
  if (page.step === "missing") return false;
  return clickWithProbe(target, page.x, page.y);
}

async function signOutBkash(tabId) {
  if (loggingOut || signingIn) return false;
  loggingOut = true;
  const target = { tabId };
  try {
    // Attaching is inside the try, so a failed attach still clears loggingOut.
    await attachDebugger(target);
    const order = await pressOrder();
    // Chrome's "started debugging" bar can move the page; mouse positions are read after it.
    if (order[0] === "mouse") await delay(800);
    let page = await readLogout(target);
    if (page.step === "missing") throw new Error("Logout was not on the bKash page");
    // Step 1: open the logout window (the way known to work first, then the other way).
    if (page.step === "menu") {
      for (const way of order) {
        if (!(await pressLogout(way, target))) continue;
        page = await waitForLogoutConfirm(target, 3000);
        if (page.step === "confirm") break;
      }
    }
    if (page.step !== "confirm") throw new Error("bKash did not open the logout confirm");
    // Step 2: "Yes, Logout", then check that bKash really logged out.
    for (const way of order) {
      if (!(await pressLogout(way, target))) continue;
      if (await loggedOutWithin(tabId, target, 4000)) {
        await noteActivity({ logoutHow: way === "page" ? "page click" : "mouse click" });
        return true;
      }
    }
    throw new Error("Logout was pressed, but bKash stayed signed in");
  } finally {
    loggingOut = false;
    await detachDebugger(target);
  }
}

/** The first look is 8 seconds after the refresh. A slow page or a slow Cloudflare check gets this much more time. */
const LOGIN_BUTTON_WAIT_MS = 12000;
const LOGIN_READY_WAIT_MS = 45000;

/** How often the form is woken again while Log In stays off. */
const WAKE_AGAIN_MS = 3000;
/** How long bKash gets to react to a press before the other way of pressing is tried. */
const PRESS_CHECK_MS = 3000;

/** Says why Log In is off. Of the email and password boxes it shows only how many characters they hold. */
function loginState(page) {
  const login = page?.login;
  if (!login) return "no Log In button";
  const parts = [];
  if (login.why) parts.push(`off: ${login.why}`);
  if (login.cloudflare && login.cloudflare !== "none") parts.push(`Cloudflare ${login.cloudflare}`);
  if (login.color) parts.push(`colour ${login.color}`);
  for (const field of Array.isArray(page.fields) ? page.fields : []) {
    const name = field.type === "password" ? "password" : "email";
    parts.push(`${name} box ${field.length} chars${field.autofilled ? " (Chrome autofill)" : ""}`);
  }
  return parts.join(", ") || (login.active ? "on" : "not ready");
}

async function signIntoBkash(tabId) {
  const resting = await chrome.storage.local.get({ rest: false });
  if (resting.rest) return false;
  if (signingIn || loggingOut) return true;
  // Already signed in (the refresh kept the session): there is no Log In to press.
  if (!(await tabOnLogin(tabId))) {
    await signedIn("Not needed: bKash is already signed in.");
    return true;
  }
  signingIn = true;
  const target = { tabId };
  try {
    // Attaching is inside the try, so a failed attach still clears signingIn.
    await attachDebugger(target);
    const order = await pressOrder();
    const useMouse = order[0] === "mouse";
    // Chrome now shows its "started debugging this browser" bar, which can push the page down.
    // Mouse positions are read after it; a PC that uses the page press does not wait for it.
    if (useMouse) await delay(800);
    let page = await readLogin(target);
    const buttonBy = Date.now() + LOGIN_BUTTON_WAIT_MS;
    while (!page.login && Date.now() < buttonBy) {
      if (!(await tabOnLogin(tabId))) {
        await signedIn("Not needed: bKash signed in by itself.");
        return true;
      }
      await delay(250);
      page = await readLogin(target);
    }
    if (!page.login) throw new Error("Log In button was not on the bKash page");
    if (!page.login.active) {
      // After the refresh Chrome holds back the saved email and password, so bKash keeps Log In off.
      // A DevTools user gesture hands them over; then the form is told the boxes have values.
      await noteActivity({ loginAt: Date.now(), login: `Waiting for Log In to turn on (${loginState(page)}).` });
      await wakeForm(target, page, useMouse);
      let wokeAt = Date.now();
      const readyBy = Date.now() + LOGIN_READY_WAIT_MS;
      while (!page.login?.active && Date.now() < readyBy) {
        await delay(250);
        if (!(await tabOnLogin(tabId))) {
          await signedIn("Not needed: bKash signed in by itself.");
          return true;
        }
        page = await readLogin(target);
        if (!page.login) break;
        if (!page.login.active && Date.now() - wokeAt > WAKE_AGAIN_MS) {
          await wakeForm(target, page, useMouse);
          wokeAt = Date.now();
        }
      }
    }
    if (!page.login?.active) throw new Error(`Log In stayed off (${loginState(page)})`);
    // Press Log In: the way known to work on this PC first (the wake may just have found out),
    // the other way if bKash does not react.
    let how = "";
    let started = false;
    for (const way of await pressOrder()) {
      if (way === "mouse") {
        // Bring Log In to the middle of the screen and read where it is right before the click.
        await runInPage(target, centerLoginButton, "document");
        await delay(150);
        page = await readLogin(target);
        if (!page.login?.active) continue;
        // A click that never reached the page goes straight to the other way.
        if (!(await clickWithProbe(target, page.login.x, page.login.y))) continue;
      } else if (!(await runInPage(target, pressLoginButton, "document", true))) {
        continue;
      }
      await holdRefreshAfterClick();
      how = way === "mouse" ? "mouse click" : "page click";
      started = await loginStarted(tabId, target, PRESS_CHECK_MS);
      if (started) break;
    }
    if (!started) throw new Error(`Log In was pressed, but bKash stayed on the login page (${loginState(await readLogin(target).catch(() => null))})`);
    const mouse = await mouseKnown();
    const mouseNote = mouse === null ? "" : mouse ? "mouse reaches the page" : "mouse does not reach the page";
    await signedIn(`Log In clicked (${[how, mouseNote].filter(Boolean).join(", ")}).`);
    return true;
  } finally {
    signingIn = false;
    await detachDebugger(target);
  }
}

async function loginFromPortal(tabId) {
  try {
    await ensureScript(tabId);
    const plan = await chrome.tabs.sendMessage(tabId, { type: "login-plan" });
    if (plan?.action === "ready") return true;
    if (plan?.waitMs) await delay(Math.min(2000, Number(plan.waitMs) || 0));
    await signIntoBkash(tabId);
    return true;
  } catch (error) {
    await rememberError(error);
    return false;
  }
}

async function ensureScript(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: "ping" });
    if (response?.ok) return;
  } catch {
    /* The open tab has no extension script yet. */
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: ["extract.js", "login-plan.js", "logout.js", "content.js"] });
}

async function signOutOfPortal(tabId, rows) {
  await holdAfterPaid(rows);
  try {
    const ok = await signOutBkash(tabId);
    if (!ok) await rememberError(new Error("bKash logout did not finish"));
    return ok;
  } catch (error) {
    await rememberError(error);
    return false;
  }
}

async function trustedClick(tabId, x, y) {
  const target = { tabId };
  await bounded(chrome.debugger.attach(target, "1.3"), 5000, "attach");
  try {
    const point = { x, y, button: "left", clickCount: 1 };
    await tool(target, "Input.dispatchMouseEvent", { ...point, type: "mouseMoved" });
    await tool(target, "Input.dispatchMouseEvent", { ...point, type: "mousePressed" });
    await tool(target, "Input.dispatchMouseEvent", { ...point, type: "mouseReleased" });
  } finally {
    await detachDebugger(target);
  }
}

async function saveSettings(message) {
  const origin = originOf(message.origin);
  if (!(await allowed(origin))) throw new Error("Allow this extension to reach " + origin);
  const seconds = Math.min(120, Math.max(15, Number(message.seconds) || 30));
  const next = { origin, seconds, enabled: message.enabled === true };
  const pasted = String(message.key || "").trim();
  if (pasted) Object.assign(next, parseBundle(pasted));
  else {
    const current = await chrome.storage.local.get({ keyId: "", secret: "" });
    if (next.enabled && (!current.keyId || !current.secret)) throw new Error("Paste the secret code from bKash Portal");
  }
  await chrome.storage.local.set(next);
  await chrome.storage.local.remove(["key", "watch"]);
  await armAlarm();
  await tellTabs();
}

async function armAlarm() {
  await chrome.alarms.clear("bkash-refresh");
  await chrome.alarms.clear("bkash-watch");
  const stored = await chrome.storage.local.get({ enabled: false, seconds: 30 });
  if (!stored.enabled) return;
  const minutes = Math.max(0.5, Number(stored.seconds) / 60);
  chrome.alarms.create("bkash-watch", { periodInMinutes: minutes, delayInMinutes: minutes });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "bkash-watch") look();
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== "complete") return;
  if (!tab.url || !tab.url.startsWith("https://merchantportal.bkash.com/")) return;
  if (/\/login/i.test(tab.url)) return;
  setTimeout(() => {
    chrome.tabs.sendMessage(tabId, { type: "read" }).catch(() => {});
  }, 1500);
});

let fastWatch = 0;

lockSecret().then(async () => {
  const stored = await chrome.storage.local.get({ build: "" });
  if (stored.build !== "1.2.24") {
    await chrome.storage.local.set({ build: "1.2.24" });
    await chrome.storage.local.remove("watch");
  }
  armAlarm();
  tellTabs();
  look();
  if (fastWatch) clearInterval(fastWatch);
  fastWatch = setInterval(() => look(), 12000);
});
chrome.runtime.onInstalled.addListener(() => lockSecret().then(armAlarm));
chrome.runtime.onStartup.addListener(() => lockSecret().then(armAlarm));
