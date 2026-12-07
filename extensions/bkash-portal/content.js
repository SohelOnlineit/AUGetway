const seen = new Set();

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
  chrome.runtime.sendMessage({ type: "bkash-rows", rows: fresh }, (response) => {
    if (response?.ok) return;
    for (const row of fresh) seen.delete(String(row.trxId || "").toUpperCase().replace(/\s+/g, ""));
  });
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
    for (let attempt = 0; attempt < 15; attempt += 1) {
      const rows = scrape();
      if (rows.length) {
        send(rows);
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
    }
  } finally {
    reading = false;
  }
}

const LOGIN_WAIT_KEY = "augetway-bkash-login-at";
let loginTimer = 0;

function clickLogin() {
  chrome.runtime.sendMessage({ type: "arm-login" }, () => void chrome.runtime.lastError);
}

function scheduleLogin(waitMs) {
  clearTimeout(loginTimer);
  loginTimer = window.setTimeout(() => {
    sessionStorage.removeItem(LOGIN_WAIT_KEY);
    clickLogin();
  }, waitMs);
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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "ping") {
    sendResponse({ ok: true });
    return;
  }
  if (message?.type === "login-plan") {
    if (!onLoginPage()) {
      readPage();
      sendResponse({ action: "ready", waitMs: 0 });
      return;
    }
    sendResponse(loginPlan(cloudflareState(document)));
    return;
  }
  if (message?.type === "login") {
    if (onLoginPage()) beginLogin();
    else readPage();
    sendResponse({ ok: true });
    return;
  }
  if (message?.type === "read") {
    readPage();
    sendResponse({ ok: true });
  }
});

setInterval(() => {
  chrome.runtime.sendMessage({ type: "portal-tick" }, () => void chrome.runtime.lastError);
}, 4000);

chrome.runtime.sendMessage({ type: "portal-config" }, (cfg) => {
  if (cfg?.enabled !== true) return;
  if (onLoginPage()) resumeLoginWait();
  else readPage();
});
