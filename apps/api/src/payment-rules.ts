/** SMS auto-confirm: the paid amount and the checkout amount are the same poisha. */
export function paidEqualsPrice(paidPoisha: number | null, pricePoisha: number | null): boolean {
  return paidPoisha !== null && pricePoisha !== null && paidPoisha > 0 && paidPoisha === pricePoisha;
}

/** A checkout can be matched only while it is still open and before its expiry. */
export function checkoutStillOpen(status: string, expiresAt: Date, now: Date): boolean {
  return (status === "waiting" || status === "pending") && expiresAt.getTime() > now.getTime();
}

/**
 * A typed transaction id is a real payment only when the notice is an official SMS or the bKash portal,
 * the id matches, and the amount is the same poisha as the checkout.
 */
export function noticeConfirmsPayment(
  notice: { officialSender: boolean; portal: boolean; amountPoisha: number | null; trx: string },
  ref: string,
  pricePoisha: number | null,
): boolean {
  if (!notice.officialSender && !notice.portal) return false;
  const id = ref.trim().toUpperCase();
  if (!id || notice.trx.trim().toUpperCase() !== id) return false;
  return paidEqualsPrice(notice.amountPoisha, pricePoisha);
}

/** One transaction id is spent after the first checkout that used it. */
export function trxAlreadyUsed(used: Iterable<string>, ref: string): boolean {
  const id = ref.trim().toUpperCase();
  if (!id) return false;
  for (const item of used) {
    if (item.trim().toUpperCase() === id) return true;
  }
  return false;
}
