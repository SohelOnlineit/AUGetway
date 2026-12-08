-- Do not run this until the owner says so.
-- Adds desk session revocation, per-phone token binding, and one transaction id per desk.

ALTER TABLE "DeskUser" ADD COLUMN IF NOT EXISTS "sessionEpoch" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Handset" ADD COLUMN IF NOT EXISTS "tokenHash" TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS "Checkout_ownerId_providerRef_key"
  ON "Checkout" ("ownerId", "providerRef")
  WHERE "providerRef" IS NOT NULL AND "providerRef" <> '';
