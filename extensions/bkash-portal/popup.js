const BUILTIN = [/^https:\/\/pay\.uniqbd\.com$/i, /^https:\/\/pay\.amarpin\.com$/i, /^http:\/\/127\.0\.0\.1(?::\d+)?$/i, /^http:\/\/localhost(?::\d+)?$/i];

function siteOrigin(value) {
  const url = new URL(String(value || "").trim());
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol === "http:" && !local) throw new Error("Use https for the desk address");
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Use an https address");
  return url.origin;
}

async function allowSite(value) {
  const origin = siteOrigin(value);
  if (BUILTIN.some((pattern) => pattern.test(origin))) return origin;
  const pattern = `${origin}/*`;
  if (await chrome.permissions.contains({ origins: [pattern] })) return origin;
  const granted = await chrome.permissions.request({ origins: [pattern] });
  if (!granted) throw new Error("The site address was not allowed");
  return origin;
}

const origin = document.querySelector("#origin");
const key = document.querySelector("#key");
const seconds = document.querySelector("#seconds");
const enabled = document.querySelector("#enabled");
const status = document.querySelector("#status");
const saved = document.querySelector("#saved");

function show(text, kind) {
  status.textContent = text;
  status.className = kind || "";
}

function describe(state) {
  if (!state) return "";
  if (state.error) return state.error;
  if (!state.at) return "";
  const when = new Date(state.at).toLocaleTimeString();
  return `Last send ${when}: ${state.saved || 0} new, ${state.matched || 0} verified, ${state.duplicate || 0} already saved`;
}

chrome.runtime.sendMessage({ type: "portal-state" }, (stored) => {
  if (!stored) return;
  origin.value = stored.origin || "https://pay.uniqbd.com";
  seconds.value = String(stored.seconds || 30);
  enabled.checked = stored.enabled === true;
  saved.textContent = stored.hasKey
    ? "একটা সিক্রেট এই কম্পিউটারে সেভ আছে। নতুন কোড দিলে সেটা বদলাবে। খালি রাখলে আগেরটাই থাকবে।"
    : "ডেস্কের bKash Portal পেজ থেকে সিক্রেট কোড বসান। কোড আর দেখানো হয় না।";
  show(describe(stored.status), stored.status?.error ? "bad" : "ok");
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.activity) showActivity(changes.activity.newValue);
  if (!changes.status) return;
  const state = changes.status.newValue;
  show(describe(state), state?.error ? "bad" : "ok");
});

function clock(ms) {
  return ms ? new Date(ms).toLocaleTimeString() : "";
}

/** One line per step, so a stop shows where it is: the desk check, the refresh, or the Log In click. */
function showActivity(activity) {
  const list = document.querySelector("#activity");
  const a = activity || {};
  const rows = [];
  if (!a.checkAt) rows.push(["Desk check", "Not yet. Keep the bKash tab open.", "bad"]);
  else if (a.check === "error") rows.push(["Desk check", `${clock(a.checkAt)}: refused. ${a.checkError}`, "bad"]);
  else if (a.check === "off") rows.push(["Desk check", `${clock(a.checkAt)}: off`, "bad"]);
  else {
    const waiting = Array.isArray(a.waiting) && a.waiting.length ? a.waiting.join(", ") : "none";
    rows.push(["Desk check", `${clock(a.checkAt)}: OK. Waiting IDs: ${waiting}`, "ok"]);
  }
  if (a.tab) rows.push(["bKash tab", a.tab, a.tab === "not open" ? "bad" : ""]);
  if (a.step) rows.push(["Now", a.step, ""]);
  rows.push(["Refresh", a.refreshAt ? `${clock(a.refreshAt)}${Array.isArray(a.refreshFor) && a.refreshFor.length ? ` for ${a.refreshFor.join(", ")}` : ""}` : "none yet", ""]);
  rows.push(["Log In", a.loginAt ? `${clock(a.loginAt)}: ${a.login}` : "none yet", /failed/i.test(a.login || "") ? "bad" : ""]);
  const logoutWhy = a.logoutWhy === "paid" ? "payment verified, 1 minute" : "no payment verified, 10 minutes after Log In";
  if (a.logoutDoneAt) rows.push(["Log out", `${clock(a.logoutDoneAt)}: done (${logoutWhy})`, "ok"]);
  else if (a.logoutPlanAt) rows.push(["Log out", `at ${clock(a.logoutPlanAt)} (${logoutWhy})`, ""]);
  list.replaceChildren(...rows.flatMap(([term, text, kind]) => {
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    dd.textContent = text;
    if (kind) dd.className = kind;
    return [dt, dd];
  }));
}

document.querySelector("#version").textContent = `v${chrome.runtime.getManifest().version}`;
chrome.storage.local.get({ activity: {} }).then((stored) => showActivity(stored.activity), () => showActivity({}));

document.querySelector("#save").addEventListener("click", async () => {
  show("Saving…");
  let site = "";
  try {
    site = await allowSite(origin.value);
  } catch (error) {
    show(error instanceof Error ? error.message : "The address was not allowed", "bad");
    return;
  }
  const response = await chrome.runtime.sendMessage({
    type: "save-settings",
    origin: site,
    key: key.value,
    seconds: Number(seconds.value),
    enabled: enabled.checked,
  });
  if (!response?.ok) {
    show(response?.message || "Could not save", "bad");
    return;
  }
  key.value = "";
  saved.textContent = "সিক্রেট সেভ হয়েছে। এই ঘরে আর দেখা যায় না।";
  show(enabled.checked ? "On. A payment request refreshes the bKash page once, then clicks Log In after 8 seconds." : "Saved. Sending is off.", "ok");
});
