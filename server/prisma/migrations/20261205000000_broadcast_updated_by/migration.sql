-- Moderator attribution (#99): who last set or cleared the banner. Shown to
-- operators on the moderator banner page only; never part of the public read.
ALTER TABLE "Broadcast" ADD COLUMN "updated_by" TEXT;
