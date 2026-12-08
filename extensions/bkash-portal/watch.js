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

/** Wait this long after the refresh before the Log In button is clicked. */
var LOGIN_AFTER_REFRESH_MS = 5000;
/** One refresh-and-login is still running during this gap, so the same request does not start another. */
var REFRESH_LOGIN_GAP_MS = 15000;

/**
 * Every payment request does the same thing: refresh the bKash tab, then click Log In.
 * The click itself waits LOGIN_AFTER_REFRESH_MS. The login page is not a separate path.
 */
function portalShouldReload(state, wants, now) {
  const key = portalWantKey(wants);
  const current = state && typeof state === "object" ? state : { key: "", attempts: 0, at: 0 };
  if (!key) return { action: "idle", state: { key: "", attempts: 0, at: 0 } };
  if (current.key !== key) return { action: "refresh-login", state: { key, attempts: 1, at: now } };
  if (Number(current.attempts) >= 3) return { action: "idle", state: current };
  if (now - Number(current.at || 0) < REFRESH_LOGIN_GAP_MS) return { action: "wait", state: current };
  return { action: "refresh-login", state: { key, attempts: Number(current.attempts || 0) + 1, at: now } };
}

if (typeof module !== "undefined" && module.exports) module.exports = { portalShouldReload, portalMayWake, portalWantKey, LOGIN_AFTER_REFRESH_MS };
