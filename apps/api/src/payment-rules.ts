/** SMS auto-confirm: the paid amount and the checkout amount are the same poisha. */
export function paidEqualsPrice(paidPoisha: number | null, pricePoisha: number | null): boolean {
  return paidPoisha !== null && pricePoisha !== null && paidPoisha > 0 && paidPoisha === pricePoisha;
}

/** A checkout can be matched only while it is still open and before its expiry. */
export function checkoutStillOpen(status: string, expiresAt: Date, now: Date): boolean {
  return (status === "waiting" || status === "pending") && expiresAt.getTime() > now.getTime();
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
