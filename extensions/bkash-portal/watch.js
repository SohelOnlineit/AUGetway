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
var LOGIN_AFTER_REFRESH_MS = 8000;
/**
 * A refresh and its Log In click are still running during this gap, so a second submit waits instead of
 * cutting it off. It must stay longer than LOGIN_AFTER_REFRESH_MS plus a slow page load.
 */
var REFRESH_LOGIN_GAP_MS = 12000;

/**
 * The desk allows 30 checks a minute from one address. One check every 2.5 seconds is 24 a minute,
 * however many bKash tabs or timers ask, so a check is never refused for asking too often.
 */
var DESK_CHECK_GAP_MS = 2500;

function deskCheckAllowed(lastAt, now) {
  return !lastAt || now - lastAt >= DESK_CHECK_GAP_MS;
}

/**
 * One submitted transaction ID gets exactly one refresh. Log In is clicked 8 seconds later, and that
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

/**
 * Off: a verified payment does not log bKash out; it logs out 10 minutes after the last Log In.
 * Set to true to log out 1 minute after a verified payment again.
 */
var LOGOUT_ON_PAID = false;
/** With LOGOUT_ON_PAID on, a verified payment logs bKash out this long after it was verified. */
var LOGOUT_AFTER_PAID_MS = 60 * 1000;
/** With no verified payment (often a wrong transaction ID), bKash is logged out this long after the login. */
var LOGOUT_AFTER_UNPAID_MS = 10 * 60 * 1000;

/**
 * When to log out. plan is { at, why } or null.
 * "login": the extension signed in (or found bKash signed in) for a request. Log out in 10 minutes,
 *          unless a verified payment has already set an earlier time.
 * "paid":  a payment was verified. Log out 1 minute from now, or earlier if a time is already set.
 */
function logoutPlan(plan, event, now) {
  const current = plan && typeof plan === "object" && Number(plan.at) > 0 ? { at: Number(plan.at), why: String(plan.why || "") } : null;
  if (event === "paid") {
    const at = now + LOGOUT_AFTER_PAID_MS;
    return { at: current ? Math.min(current.at, at) : at, why: "paid" };
  }
  if (current && current.why === "paid") return current;
  return { at: now + LOGOUT_AFTER_UNPAID_MS, why: "unpaid" };
}

function logoutIsDue(plan, now) {
  return Boolean(plan && Number(plan.at) > 0 && now >= Number(plan.at));
}

/**
 * A new transaction ID gets a refresh, a Log In 8 seconds later, and then a read of bKash's list.
 * A logout that falls due during that time waits, so the new ID is always looked at before bKash
 * is logged out. Without this, an ID sent a few seconds before the logout was marked done unread.
 */
var LOGOUT_HOLD_MS = 30 * 1000;
/** A Log In this long after the refresh belongs to another request and does not move the hold. */
var LOGOUT_HOLD_LOGIN_MS = 60 * 1000;

/**
 * hold is { at, loginAt, ids }: the last refresh for new IDs, the Log In after it, and those IDs.
 * wants is the desk's waiting list, or null when the desk did not answer.
 * Returns the time the hold ends, or 0 when the logout may go now. The hold ends as soon as none of
 * those IDs is waiting (verified, or dropped), or 30 seconds after the refresh or its Log In.
 */
function logoutHeldUntil(hold, wants, now) {
  if (!hold || typeof hold !== "object") return 0;
  const at = Number(hold.at) || 0;
  if (at <= 0) return 0;
  const loginAt = Number(hold.loginAt) || 0;
  const since = loginAt > at && loginAt - at <= LOGOUT_HOLD_LOGIN_MS ? loginAt : at;
  const until = since + LOGOUT_HOLD_MS;
  if (now >= until) return 0;
  const ids = (Array.isArray(hold.ids) ? hold.ids : [])
    .map((id) => String(id || "").trim().toUpperCase())
    .filter(Boolean);
  if (!ids.length) return 0;
  if (Array.isArray(wants)) {
    const waiting = new Set(wants.map((item) => String(item?.trxId || "").trim().toUpperCase()).filter(Boolean));
    if (!ids.some((id) => waiting.has(id))) return 0;
  }
  return until;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    portalShouldReload, portalMayWake, portalWantKey, logoutPlan, logoutIsDue, deskCheckAllowed, logoutHeldUntil, LOGOUT_ON_PAID,
    LOGIN_AFTER_REFRESH_MS, REFRESH_LOGIN_GAP_MS, DESK_CHECK_GAP_MS, LOGOUT_AFTER_PAID_MS, LOGOUT_AFTER_UNPAID_MS,
    LOGOUT_HOLD_MS, LOGOUT_HOLD_LOGIN_MS,
  };
}
