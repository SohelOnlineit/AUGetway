import { createHash, randomBytes } from "node:crypto";

// Crockford base32: no I, L, O or U, so the key can be read off a screen and typed without mix-ups.
const KEY_LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A desk-issued phone key, such as 7K2QX-M9P4D-WT3RN-8HJ6C: 20 random letters (100 bits).
 * The hash is what the database stores. The plain key is shown once.
 */
export function newPhoneKey(): string {
  const bytes = randomBytes(20);
  let plain = "";
  // 256 is a multiple of 32, so every letter is equally likely.
  for (const byte of bytes) plain += KEY_LETTERS[byte & 31];
  return plain.match(/.{5}/g)!.join("-");
}

/** How a typed key is read: case, dashes and spaces do not matter, O is 0 and I or L is 1. */
export function normalizePhoneKey(input: string): string {
  return input.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1").replace(/[^0-9A-Z]/g, "");
}

export function hashPhoneKey(secret: string): string {
  return createHash("sha256").update(secret.trim()).digest("hex");
}

/** The stored hash of a new key. */
export function storedPhoneKeyHash(secret: string): string {
  return hashPhoneKey(normalizePhoneKey(secret));
}

/**
 * Every stored hash a typed key may match. A new key matches however it was typed. An older key
 * (base64url, case-sensitive) matches exactly, with a period, quote or space copied along dropped.
 */
export function phoneKeyHashes(input: string): string[] {
  const exact = input.trim().replace(/^[^A-Za-z0-9_-]+|[^A-Za-z0-9_-]+$/g, "");
  const hashes = new Set([hashPhoneKey(exact)]);
  const plain = normalizePhoneKey(input);
  if (plain.length >= 16) hashes.add(hashPhoneKey(plain));
  return [...hashes];
}
