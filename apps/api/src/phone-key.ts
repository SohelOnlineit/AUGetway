import { createHash, randomBytes } from "node:crypto";

/** A desk-issued phone key. The hash is what the database stores. The plain key is shown once. */
export function newPhoneKey(): string {
  return randomBytes(18).toString("base64url");
}

export function hashPhoneKey(secret: string): string {
  return createHash("sha256").update(secret.trim()).digest("hex");
}
