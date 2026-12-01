/**
 * The only network that may open the admin desk. Keep this the same as
 * apps/api/src/office-network.ts. This copy cannot use Node, because the page check runs at the edge.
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

export function isLocalNetwork(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const ip = raw.trim().toLowerCase().replace(/^::ffff:/, "");
  return ip === "127.0.0.1" || ip === "::1";
}
