-- Co-managers: extra people who manage one event, each with their own admin link.
-- Only the SHA-256 hash of a link token is stored, so one link can be reissued or revoked
-- without affecting the original manager or any other co-manager.
--
-- "addedById" records which co-manager added a row (null = the original manager), so removing
-- a co-manager can remove everyone they added. A Telegram or Discord account links to at most
-- one co-manager per event.
--
-- Additive only: a new table, no change to existing ones. IF NOT EXISTS keeps this safe on a
-- database where the table was created by hand.

CREATE TABLE IF NOT EXISTS "EventCoManager" (
    "id" TEXT NOT NULL,
    "eventId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "chatId" TEXT,
    "telegramHandle" TEXT,
    "discordId" TEXT,
    "discordUsername" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "linkToken" TEXT,
    "linkTokenExpires" TIMESTAMP(3),
    "addedById" TEXT,

    CONSTRAINT "EventCoManager_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "EventCoManager_tokenHash_key" ON "EventCoManager"("tokenHash");
CREATE UNIQUE INDEX IF NOT EXISTS "EventCoManager_linkToken_key" ON "EventCoManager"("linkToken");
CREATE UNIQUE INDEX IF NOT EXISTS "EventCoManager_eventId_chatId_key" ON "EventCoManager"("eventId", "chatId");
CREATE UNIQUE INDEX IF NOT EXISTS "EventCoManager_eventId_discordId_key" ON "EventCoManager"("eventId", "discordId");
CREATE INDEX IF NOT EXISTS "EventCoManager_eventId_idx" ON "EventCoManager"("eventId");
CREATE INDEX IF NOT EXISTS "EventCoManager_chatId_idx" ON "EventCoManager"("chatId");
CREATE INDEX IF NOT EXISTS "EventCoManager_discordId_idx" ON "EventCoManager"("discordId");
CREATE INDEX IF NOT EXISTS "EventCoManager_addedById_idx" ON "EventCoManager"("addedById");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EventCoManager_eventId_fkey') THEN
        ALTER TABLE "EventCoManager" ADD CONSTRAINT "EventCoManager_eventId_fkey"
            FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EventCoManager_addedById_fkey') THEN
        ALTER TABLE "EventCoManager" ADD CONSTRAINT "EventCoManager_addedById_fkey"
            FOREIGN KEY ("addedById") REFERENCES "EventCoManager"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- Every hosted table gets RLS with a deny-all policy (see 20261003000200_enable_rls).
ALTER TABLE "EventCoManager" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Deny_Public_Access" ON "EventCoManager";
CREATE POLICY "Deny_Public_Access" ON "EventCoManager" FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
