/**
 * The only network that may open the admin desk. The same rule is in
 * apps/web/src/lib/office-network.ts, which runs before the page is sent.
 */
export const OFFICE_NETWORK = "103.114.38.0/24";

/** True for 103.114.38.0 through 103.114.38.255, including an IPv4-mapped form. */
export function isOfficeNetwork(raw: string | null | undefined): boolean {
  if (!raw) return false;
  let ip = raw.trim().toLowerCase();
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const octet = Number(part);
    if (octet > 255 || String(octet) !== part) return false;
    octets.push(octet);
  }
  return octets[0] === 103 && octets[1] === 114 && octets[2] === 38;
}
