-- Promoting a player to co-manager: remember which player the co-manager came from.
-- Nullable, so every existing row stays valid. Removing the player sets it back to null and
-- the co-manager keeps access. NULLs do not collide in the unique index, so any number of
-- co-managers may have no player, but one player can be promoted once per event.
--
-- "EventCoManager" already exists with RLS enabled, so nothing about row level security changes.
-- Guarded so it is safe to re-run on a database where it was applied by hand.

ALTER TABLE "EventCoManager" ADD COLUMN IF NOT EXISTS "participantId" INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS "EventCoManager_eventId_participantId_key" ON "EventCoManager"("eventId", "participantId");
CREATE INDEX IF NOT EXISTS "EventCoManager_participantId_idx" ON "EventCoManager"("participantId");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EventCoManager_participantId_fkey') THEN
        ALTER TABLE "EventCoManager" ADD CONSTRAINT "EventCoManager_participantId_fkey"
            FOREIGN KEY ("participantId") REFERENCES "Participant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
