-- Do not run this until the owner says so.
-- Desk session revocation, per-phone token binding, one transaction id per desk,
-- a desk-issued phone key, one-time two-factor recovery codes, and the staff two-factor switch.

ALTER TABLE "DeskUser" ADD COLUMN IF NOT EXISTS "sessionEpoch" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Handset" ADD COLUMN IF NOT EXISTS "tokenHash" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Handset" ADD COLUMN IF NOT EXISTS "loginSecretHash" TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS "Checkout_ownerId_providerRef_key"
  ON "Checkout" ("ownerId", "providerRef")
  WHERE "providerRef" IS NOT NULL AND "providerRef" <> '';

CREATE UNIQUE INDEX IF NOT EXISTS "Handset_loginSecretHash_key"
  ON "Handset" ("loginSecretHash")
  WHERE "loginSecretHash" <> '';

ALTER TABLE "SecuritySettings" ADD COLUMN IF NOT EXISTS "requireStaffTwoFactor" BOOLEAN NOT NULL DEFAULT false;

-- A transaction id that already approved an order. Safe if prisma db push already created it.
CREATE TABLE IF NOT EXISTS "SpentTrx" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "trxId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SpentTrx_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SpentTrx_ownerId_trxId_key" ON "SpentTrx"("ownerId", "trxId");

CREATE TABLE IF NOT EXISTS "TwoFactorRecovery" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TwoFactorRecovery_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TwoFactorRecovery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "DeskUser"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "TwoFactorRecovery_userId_codeHash_key" ON "TwoFactorRecovery"("userId", "codeHash");
CREATE INDEX IF NOT EXISTS "TwoFactorRecovery_userId_idx" ON "TwoFactorRecovery"("userId");
