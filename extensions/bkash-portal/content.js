const seen = new Set();

function portalAlive() {
  try {
    return Boolean(chrome.runtime && chrome.runtime.id);
  } catch {
    return false;
  }
}

function portalSend(message, onReply) {
  if (!portalAlive()) return false;
  try {
    chrome.runtime.sendMessage(message, (response) => {
      let failed = false;
      try {
        failed = Boolean(chrome.runtime.lastError);
      } catch {
        failed = true;
      }
      if (typeof onReply === "function") onReply(failed ? undefined : response);
    });
    return true;
  } catch {
    return false;
  }
}

function onLoginPage() {
  return /\/login\/?$/i.test(location.pathname);
}

function matrixFrom(table) {
  const lines = [...table.querySelectorAll("tr")].map((row) =>
    [...row.querySelectorAll("th, td")].map((cell) => cell.innerText.replace(/\s+/g, " ").trim()),
  );
  return lines.filter((line) => line.some(Boolean));
}

function scrape() {
  if (onLoginPage() || !globalThis.AUGetwayBkash) return [];
  const rows = [];
  for (const table of document.querySelectorAll("table, [role='table']")) {
    rows.push(...globalThis.AUGetwayBkash.rowsFromMatrix(matrixFrom(table)));
  }
  if (rows.length) return rows;
  const seenLine = new Set();
  for (const row of document.querySelectorAll("tr, [role='row']")) {
    const parsed = globalThis.AUGetwayBkash.rowsFromLine(row.innerText);
    if (!parsed || seenLine.has(parsed.trxId)) continue;
    seenLine.add(parsed.trxId);
    rows.push(parsed);
  }
  return rows;
}

function send(rows) {
  const fresh = [];
  for (const row of rows) {
    const id = String(row.trxId || "").toUpperCase().replace(/\s+/g, "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    fresh.push(row);
  }
  if (!fresh.length) return;
  const sent = portalSend({ type: "bkash-rows", rows: fresh }, (response) => {
    if (response?.ok) return;
    for (const row of fresh) seen.delete(String(row.trxId || "").toUpperCase().replace(/\s+/g, ""));
  });
  if (!sent) {
    for (const row of fresh) seen.delete(String(row.trxId || "").toUpperCase().replace(/\s+/g, ""));
  }
}

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  if (!event.data || event.data.source !== "augetway-bkash" || !Array.isArray(event.data.rows)) return;
  send(event.data.rows);
});

let reading = false;

async function readPage() {
  if (onLoginPage() || reading) return;
  reading = true;
  try {
    // Look every half second for 15 seconds; bKash's own list request is also caught by page-hook.js.
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const rows = scrape();
      if (rows.length) {
        send(rows);
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 500));
    }
  } finally {
    reading = false;
  }
}

const LOGIN_WAIT_KEY = "augetway-bkash-login-at";
const LOGIN_AFTER_REFRESH_MS = 8000;
let loginTimer = 0;

/** If the Log In click fails, only the click is tried again (no refresh), 3 seconds apart. */
const LOGIN_CLICK_TRIES = 3;
const LOGIN_RETRY_MS = 3000;

function clickLogin(tryNumber = 1) {
  portalSend({ type: "arm-login" }, (response) => {
    if (response?.ok === true || tryNumber >= LOGIN_CLICK_TRIES || !onLoginPage()) return;
    clearTimeout(loginTimer);
    loginTimer = window.setTimeout(() => clickLogin(tryNumber + 1), LOGIN_RETRY_MS);
  });
}

function scheduleLogin(waitMs) {
  clearTimeout(loginTimer);
  loginTimer = window.setTimeout(() => {
    sessionStorage.removeItem(LOGIN_WAIT_KEY);
    clickLogin();
  }, waitMs);
}

/** A payment request refreshed this tab. Click Log In once 8 seconds have passed since that refresh. */
function loginAfterRefresh() {
  portalSend({ type: "take-armed-login" }, (response) => {
    if (response?.armed !== true) return;
    const started = typeof performance !== "undefined" && performance.timeOrigin ? performance.timeOrigin : Date.now();
    const wait = Math.max(0, LOGIN_AFTER_REFRESH_MS - (Date.now() - started));
    scheduleLogin(wait);
  });
}

function beginLogin() {
  if (!onLoginPage()) return;
  const plan = loginPlan(cloudflareState(document));
  scheduleLogin(plan.waitMs);
}

function resumeLoginWait() {
  if (!onLoginPage() || !sessionStorage.getItem(LOGIN_WAIT_KEY)) return;
  beginLogin();
}

function trustedPoint(x, y) {
  return new Promise((resolve) => {
    const sent = portalSend({ type: "trusted-click", x, y }, (response) => {
      resolve(response?.ok === true);
    });
    if (!sent) resolve(false);
  });
}

async function logoutPortal() {
  if (onLoginPage() || typeof logoutTarget !== "function") return true;
  let page = logoutTarget(document);
  if (page.step === "missing") return true;
  if (page.step === "menu") {
    if (!(await trustedPoint(page.x, page.y))) return false;
    for (let attempt = 0; attempt < 12 && page.step !== "confirm"; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 250));
      page = logoutTarget(document);
    }
  }
  if (page.step !== "confirm") return false;
  return trustedPoint(page.x, page.y);
}

/**
 * A submitted transaction ID is still not verified while bKash is signed in: read the list on screen again,
 * and ask page-hook.js to repeat bKash's own list request (no page refresh). The repeat runs at most every
 * 5 seconds in the first 2 minutes after the page loaded, then every 15 seconds.
 */
const pageLoadedAt = Date.now();
let lastRepeatAt = 0;

function recheck() {
  if (onLoginPage()) return;
  send(scrape());
  const now = Date.now();
  const gap = now - pageLoadedAt < 120000 ? 5000 : 15000;
  if (now - lastRepeatAt < gap) return;
  lastRepeatAt = now;
  window.postMessage({ source: "augetway-bkash-cmd", cmd: "refetch" }, window.location.origin);
}

function reply(sendResponse, payload) {
  try {
    sendResponse(payload);
  } catch {
    /* The extension was reloaded while this bKash tab stayed open. */
  }
}

try {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    try {
      if (!portalAlive()) return;
      if (message?.type === "ping") {
        reply(sendResponse, { ok: true });
        return;
      }
      if (message?.type === "login-plan") {
        if (!onLoginPage()) {
          readPage();
          reply(sendResponse, { action: "ready", waitMs: 0 });
          return;
        }
        reply(sendResponse, loginPlan(cloudflareState(document)));
        return;
      }
      if (message?.type === "login") {
        if (onLoginPage()) beginLogin();
        else readPage();
        reply(sendResponse, { ok: true });
        return;
      }
      if (message?.type === "logout") {
        logoutPortal().then((ok) => reply(sendResponse, { ok: ok === true }));
        return true;
      }
      if (message?.type === "read") {
        readPage();
        reply(sendResponse, { ok: true });
        return;
      }
      if (message?.type === "recheck") {
        recheck();
        reply(sendResponse, { ok: true });
      }
    } catch {
      /* Same reload case. A dead page script must not surface as an extension error. */
    }
  });
} catch {
  /* Context was already gone when this script started. */
}

const portalTick = window.setInterval(() => {
  if (!portalSend({ type: "portal-tick" })) window.clearInterval(portalTick);
}, 1000);

portalSend({ type: "portal-config" }, (cfg) => {
  if (cfg?.enabled !== true) return;
  loginAfterRefresh();
  if (!onLoginPage()) readPage();
});
