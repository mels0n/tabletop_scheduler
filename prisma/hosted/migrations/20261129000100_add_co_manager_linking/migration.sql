-- Co-manager linking: a co-manager can link their own Telegram (single-use short-lived token
-- redeemed by the bot) and a recovery link can be DMed to them (60 s cooldown per row).
--
-- Additive only: three nullable columns and one unique index on the existing EventCoManager
-- table. IF NOT EXISTS keeps this safe on a database where the columns were added by hand.

ALTER TABLE "EventCoManager" ADD COLUMN IF NOT EXISTS "linkToken" TEXT;
ALTER TABLE "EventCoManager" ADD COLUMN IF NOT EXISTS "linkTokenExpires" TIMESTAMP(3);
ALTER TABLE "EventCoManager" ADD COLUMN IF NOT EXISTS "recoverySentAt" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "EventCoManager_linkToken_key" ON "EventCoManager"("linkToken");
