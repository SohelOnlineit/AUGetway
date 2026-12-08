/** The unmatched transaction ids an order gets before it waits for a manual check. */
export const PROOF_TRIES = 3;

/** A transaction id that does not match the payment can be submitted on the third try, and then the order stays pending. */
export function unmatchedAttempt(tries: number): "retry" | "pending" {
  return tries >= PROOF_TRIES ? "pending" : "retry";
}

export function attemptsLeft(tries: number) {
  return Math.max(0, PROOF_TRIES - tries);
}

/**
 * Whether this unmatched id may wake the bKash portal (one refresh and Log In). tries counts this id.
 * Only an order's first three ids do. A later id on the same order, which is pending by then, is still
 * saved and still matches once bKash's list is read for someone else, but it no longer refreshes or signs
 * in bKash, so a customer sending wrong ids again and again cannot keep bKash signed in.
 */
export function portalLookAllowed(tries: number) {
  return tries <= PROOF_TRIES;
}
