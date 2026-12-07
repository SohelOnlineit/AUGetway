import { customerApiPath } from "./customer-path";
import { isLoopback } from "./limits";
import { isOfficeNetwork } from "./office-network";
import { portalIpAllowed, portalRule } from "./portal-bkash";

export { customerApiPath };

type AllowReader = {
  brandSetting: {
    findMany: (args: { select: { prefs: true } }) => Promise<Array<{ prefs: unknown }>>;
  };
};

const CACHE_MS = 15_000;
let cached: { at: number; allow: string[] } | null = null;

function allowFromPrefs(prefs: unknown) {
  if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) return [];
  const raw = (prefs as Record<string, unknown>).portalAllow;
  if (typeof raw !== "string") return [];
  const allow: string[] = [];
  for (const part of raw.split(/[\s,]+/)) {
    const ip = portalRule(part);
    if (ip && !allow.includes(ip)) allow.push(ip);
  }
  return allow;
}

/** Drop the short cache after the desk saves a new address, so it works on the next request. */
export function forgetSavedAllow() {
  cached = null;
}

export async function savedAllowList(prisma: AllowReader) {
  const now = Date.now();
  if (cached && now - cached.at < CACHE_MS) return cached.allow;
  const rows = await prisma.brandSetting.findMany({ select: { prefs: true } });
  const allow: string[] = [];
  for (const row of rows) {
    for (const ip of allowFromPrefs(row.prefs)) {
      if (!allow.includes(ip)) allow.push(ip);
    }
  }
  cached = { at: now, allow };
  return allow;
}

/**
 * The office block, this machine, and every address saved under Allowed addresses.
 * A customer paying a checkout is not asked. Call this only for the rest of the site.
 */
export async function networkMayEnter(prisma: AllowReader, address: string) {
  if (!address) return false;
  if (isLoopback(address) || isOfficeNetwork(address)) return true;
  try {
    return portalIpAllowed(address, await savedAllowList(prisma));
  } catch {
    return false;
  }
}
