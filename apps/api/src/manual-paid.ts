export type ManualPaidInput = {
  isMainAdmin: boolean;
  providerRef: string;
  reason: string;
  twoFactor: "off" | "ok" | "missing" | "wrong";
  /** True when a received payment message has this id and the same amount, and the id is not already spent. */
  smsMatched: boolean;
};

/**
 * Staff may mark paid only when the transaction id is on a received payment message for this amount.
 * A typed id with no such message, or a blank id, is a main-admin override (bank transfer and the like).
 */
export function manualPaidMode(input: ManualPaidInput): "trx" | "override" {
  if (input.providerRef && input.smsMatched) return "trx";
  if (!input.isMainAdmin) {
    throw new Error(input.providerRef ? "STAFF_NEEDS_SMS" : "STAFF_NEEDS_TRX");
  }
  const reason = input.reason.trim();
  if (reason.length < 8 || reason.length > 500) {
    throw new Error("REASON_REQUIRED");
  }
  if (input.twoFactor === "off") throw new Error("TWO_FACTOR_OFF");
  if (input.twoFactor !== "ok") throw new Error("TWO_FACTOR_BAD");
  return "override";
}
