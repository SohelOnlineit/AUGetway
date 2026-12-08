export type ManualPaidInput = {
  isMainAdmin: boolean;
  providerRef: string;
  reason: string;
  twoFactor: "off" | "ok" | "missing" | "wrong";
};

/** Staff may mark paid only with a transaction id. A blank id is a main-admin override. */
export function manualPaidMode(input: ManualPaidInput): "trx" | "override" {
  if (input.providerRef) return "trx";
  if (!input.isMainAdmin) {
    throw new Error("STAFF_NEEDS_TRX");
  }
  const reason = input.reason.trim();
  if (reason.length < 8 || reason.length > 500) {
    throw new Error("REASON_REQUIRED");
  }
  if (input.twoFactor === "off") throw new Error("TWO_FACTOR_OFF");
  if (input.twoFactor !== "ok") throw new Error("TWO_FACTOR_BAD");
  return "override";
}
