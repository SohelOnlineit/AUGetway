import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

export type PortalPaymentInput = {
  trxId?: string;
  amount?: string;
  counterparty?: string;
  at?: string;
  type?: string;
  status?: string;
};

export type PortalPayment = {
  trxId: string;
  amount: string;
  counterparty: string;
  at: string;
};

const DEBIT = ["refund", "revers", "cash out", "cashout", "settlement", "b2b", "debit", "payout", "withdraw", "send money", "fee", "charge", "commission"];
const CREDIT = ["payment", "collection", "cash in", "cashin", "merchant", "received", "credit", "sale"];
const BAD_STATUS = ["fail", "unsuccess", "incomplete", "revers", "cancel", "hold", "declin", "reject", "pending", "process"];
const SUCCESS = ["success", "complete", "settl", "approv", "done", "paid"];

function money(value: string) {
  const amount = Number(value.replace(/,/g, "").replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 500000) return "";
  return amount.toFixed(2);
}

/** A customer wallet as digits, or the masked form the portal shows (017****1234). */
export function portalCounterparty(value: string) {
  const compact = value.trim().replace(/\s+/g, "");
  if (!/^[0-9*xX]{6,20}$/.test(compact)) return "";
  const digits = compact.replace(/\D/g, "");
  if (/^8801[3-9]\d{8}$/.test(digits)) return `0${digits.slice(3)}`;
  if (/^01[3-9]\d{8}$/.test(digits)) return digits;
  if (/[x*]/i.test(compact) && digits.length >= 3) return compact.slice(0, 20);
  return "";
}

function allowsMovement(type: string, status: string) {
  const kind = type.toLowerCase();
  const state = status.toLowerCase();
  if (BAD_STATUS.some((word) => state.includes(word))) return false;
  if (DEBIT.some((word) => kind.includes(word))) return false;
  // The merchant table often has an amount and a transaction id, with the type or the status left blank.
  if (!kind || !state) return true;
  if (CREDIT.some((word) => kind.includes(word))) return true;
  return SUCCESS.some((word) => state.includes(word));
}

/**
 * Keep a completed collection from the merchant portal.
 * Refunds, failed rows, and anything that is not a transaction id are dropped.
 */
export function acceptPortalPayment(input: PortalPaymentInput, readRef: (value: string) => string): PortalPayment | null {
  const trxId = readRef(input.trxId ?? "");
  const amount = money(input.amount ?? "");
  if (!trxId || !amount) return null;
  if (!allowsMovement(input.type ?? "", input.status ?? "")) return null;
  const at = (input.at ?? "").replace(/[^0-9/: -]/g, "").trim().slice(0, 32);
  return {
    trxId,
    amount,
    counterparty: portalCounterparty(input.counterparty ?? ""),
    at,
  };
}

export type PortalWire = {
  trxId: string;
  amount: string;
  counterparty: string;
  at: string;
  type: string;
  status: string;
};

function clip(value: unknown, max: number) {
  return String(value ?? "").replace(/[\r\n]/g, "").trim().slice(0, max);
}

/** The exact fields that are signed. The extension builds this same list before it signs. */
export function portalWirePayments(rows: PortalPaymentInput[]): PortalWire[] {
  return rows.slice(0, 40).map((row) => ({
    trxId: clip(row.trxId, 40),
    amount: clip(row.amount, 20),
    counterparty: clip(row.counterparty, 24),
    at: clip(row.at, 40),
    type: clip(row.type, 40),
    status: clip(row.status, 40),
  }));
}

export type PortalWantRow = { trxId: string; checkoutId: string | null };
export type PortalOrderState = { id: string; status: string };

/** An order whose submitted ids need no more portal looks. */
const FINISHED_ORDER = new Set(["paid", "failed", "expired"]);

/**
 * Which submitted ids are finished, and whether the extension should log bKash out.
 * - paidIds: ids that an order was paid with (the old rule).
 * - orders: the orders the waiting ids were submitted for. Once one is paid, failed or expired, every id
 *   submitted for it is finished too, so a wrong id sent before the right one stops waiting.
 * Logout is due when a payment was verified: an id was paid, or an order with a waiting id was paid.
 */
export function settlePortalWants(rows: PortalWantRow[], paidIds: string[], orders: PortalOrderState[]) {
  const finished = new Set(orders.filter((order) => FINISHED_ORDER.has(order.status)).map((order) => order.id));
  const paidOrders = new Set(orders.filter((order) => order.status === "paid").map((order) => order.id));
  const paid = new Set(paidIds);
  const drop = new Set<string>();
  let logout = paidIds.length > 0;
  for (const row of rows) {
    if (paid.has(row.trxId)) drop.add(row.trxId);
    if (row.checkoutId && finished.has(row.checkoutId)) drop.add(row.trxId);
    if (row.checkoutId && paidOrders.has(row.checkoutId)) logout = true;
  }
  return { drop: [...drop], logout };
}

/** What the signature covers. Not JSON, so spacing cannot change the meaning. */
/** Signed by the extension when it asks which submitted transaction ids still need a portal look. */
export function portalWantsCanonical(ts: string, nonce: string) {
  return `${ts}.${nonce}.wants`;
}

export function portalCanonical(ts: string, nonce: string, rows: PortalWire[]) {
  const lines = rows.map((row) => [row.trxId, row.amount, row.counterparty, row.at, row.type, row.status].join("|"));
  return `${ts}.${nonce}.${lines.join("\n")}`;
}

export function portalTimestampOk(ts: string, now = Date.now()) {
  if (!/^\d{12,13}$/.test(ts)) return false;
  const value = Number(ts);
  return Number.isFinite(value) && Math.abs(now - value) <= 120_000;
}

export function portalNonceOk(nonce: string) {
  return /^[A-Za-z0-9_-]{16,80}$/.test(nonce);
}

export function portalSignHex(secret: string, canonical: string) {
  return createHmac("sha256", secret).update(canonical).digest("hex");
}

export function portalSignatureOk(secret: string, canonical: string, presented: string) {
  const got = presented.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(got) || !secret) return false;
  const left = Buffer.from(portalSignHex(secret, canonical), "hex");
  const right = Buffer.from(got, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

/** A real IPv4 or a full IPv6 address. Anything else, including a network range, is refused. */
export function portalIp(raw: string): string {
  let address = raw.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const zone = address.indexOf("%");
  if (zone >= 0) address = address.slice(0, zone);
  if (address.startsWith("::ffff:")) {
    const v4 = address.slice(7);
    if (isIP(v4) === 4) return v4;
  }
  if (isIP(address) === 4) return address;
  if (isIP(address) !== 6) return "";
  const halves = address.split("::");
  if (halves.length > 2) return "";
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves[1] ? halves[1].split(":") : [];
  const missing = address.includes("::") ? 8 - head.length - tail.length : 0;
  if (missing < 0) return "";
  const groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  if (groups.length !== 8 || groups.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return "";
  return groups.map((part) => part.padStart(4, "0")).join(":");
}

/** 103.114.38.0/24. The same block that may open the whole admin desk. */
function isOfficeBlock(ip: string) {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => Number(part));
  return octets[0] === 103 && octets[1] === 114 && octets[2] === 38 && octets.every((octet) => octet <= 255);
}

/** One address, or an IPv4 block such as 103.114.38.0/24. Anything else is refused. */
export function portalRule(raw: string): string {
  const text = raw.trim();
  const slash = text.indexOf("/");
  if (slash === -1) return portalIp(text);
  const ip = portalIp(text.slice(0, slash));
  const bitsText = text.slice(slash + 1);
  if (!ip || ip.includes(":") || !/^\d{1,2}$/.test(bitsText)) return "";
  const bits = Number(bitsText);
  if (bits > 32) return "";
  return `${ip}/${bits}`;
}

function ipv4InCidr(ip: string, cidr: string): boolean {
  const [base, bitsText] = cidr.split("/");
  const bits = Number(bitsText);
  const address = ipv4Number(ip);
  const network = ipv4Number(base);
  if (address === null || network === null || bits < 0 || bits > 32) return false;
  if (bits === 0) return true;
  const mask = (0xffffffff << (32 - bits)) >>> 0;
  return (address & mask) === (network & mask);
}

function ipv4Number(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = ((value << 8) + octet) >>> 0;
  }
  return value;
}

export function portalIpAllowed(client: string, allow: string[]) {
  const seen = portalIp(client);
  if (!seen) return false;
  // The office block may send portal payments without being typed on the bKash Portal page.
  if (isOfficeBlock(seen)) return true;
  return allow.some((item) => {
    const rule = portalRule(item);
    if (!rule) return false;
    if (rule.includes("/")) return !seen.includes(":") && ipv4InCidr(seen, rule);
    return rule === seen;
  });
}

/** The same shape the SMS matcher already understands: received, amount, TrxID, and the payer number. */
export function portalNoticeBody(payment: PortalPayment) {
  const from = payment.counterparty ? ` from ${payment.counterparty}` : "";
  const at = payment.at ? ` at ${payment.at}` : "";
  return `You have received Tk ${payment.amount}${from}. TrxID ${payment.trxId}${at}.`.slice(0, 480);
}
