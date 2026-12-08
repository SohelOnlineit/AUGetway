import { createHash, randomBytes } from "node:crypto";

/** Letters and digits only, so a typed dash does not change the code. */
export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

export function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(normalizeRecoveryCode(code)).digest("hex");
}

/** Eight one-time codes. Each is 10 hex characters. The plain text is shown once; the hash is stored. */
export function newRecoveryCodes(count = 8): { plain: string; hash: string }[] {
  const out: { plain: string; hash: string }[] = [];
  const seen = new Set<string>();
  while (out.length < count) {
    const plain = randomBytes(5).toString("hex");
    if (seen.has(plain)) continue;
    seen.add(plain);
    out.push({ plain, hash: hashRecoveryCode(plain) });
  }
  return out;
}
