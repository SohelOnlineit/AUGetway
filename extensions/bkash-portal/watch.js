function portalWantKey(wants) {
  return (Array.isArray(wants) ? wants : [])
    .map((item) => `${String(item?.trxId || "").trim().toUpperCase()}@${String(item?.at || "")}`)
    .filter((item) => !item.startsWith("@"))
    .sort()
    .join(",");
}

/** After a paid order the portal stays logged out until a transaction id that is not finished arrives. */
function portalMayWake(resting, restKey, wants) {
  if (!resting) return "run";
  const ids = (Array.isArray(wants) ? wants : [])
    .map((item) => String(item?.trxId || "").trim().toUpperCase())
    .filter(Boolean);
  if (!ids.length) return "rest";
  const done = new Set(String(restKey || "").split(",").filter(Boolean));
  if (ids.every((id) => done.has(id))) return "rest";
  return "wake";
}

/** Decide when the bKash tab may reload. Login retries stay on the page. A transactions page reloads at most three times. */
function portalShouldReload(state, wants, now, mode) {
  const key = portalWantKey(wants);
  const current = state && typeof state === "object" ? state : { key: "", attempts: 0, at: 0 };
  if (!key) return { action: "idle", state: { key: "", attempts: 0, at: 0 } };
  const loggingIn = mode === "login";
  const action = loggingIn ? "login" : "reload";
  if (current.key !== key) return { action, state: { key, attempts: 1, at: now } };
  const cap = loggingIn ? 12 : 3;
  const gap = loggingIn ? 8000 : 30000;
  if (Number(current.attempts) >= cap) return { action: "idle", state: current };
  if (now - Number(current.at || 0) < gap) return { action: "wait", state: current };
  return { action, state: { key, attempts: Number(current.attempts || 0) + 1, at: now } };
}

if (typeof module !== "undefined" && module.exports) module.exports = { portalShouldReload, portalMayWake, portalWantKey };
