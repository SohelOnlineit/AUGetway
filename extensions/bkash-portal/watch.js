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
/** A refresh and its Log In click are still running during this gap, so a second submit waits instead of cutting it off. */
var REFRESH_LOGIN_GAP_MS = 15000;

/**
 * One submitted transaction ID gets exactly one refresh. Log In is clicked 5 seconds later, and that
 * submit is never refreshed again. A new submit (a new ID, or the same ID sent again) gets its own refresh.
 * state.key holds the submits already refreshed, as "TRXID@time" items.
 */
function portalShouldReload(state, wants, now) {
  const current = state && typeof state === "object" ? state : { key: "", at: 0 };
  const done = new Set(String(current.key || "").split(",").filter(Boolean));
  const items = portalWantKey(wants).split(",").filter(Boolean);
  const fresh = items.filter((item) => !done.has(item));
  if (!fresh.length) return { action: "idle", state: { key: [...done].join(","), at: Number(current.at || 0) } };
  const last = Number(current.at || 0);
  if (last && now - last < REFRESH_LOGIN_GAP_MS) return { action: "wait", state: current };
  return { action: "refresh-login", state: { key: [...done, ...fresh].slice(-40).join(","), at: now }, fresh };
}

if (typeof module !== "undefined" && module.exports) module.exports = { portalShouldReload, portalMayWake, portalWantKey, LOGIN_AFTER_REFRESH_MS };
