-- Milestones (#499, ADR-0014 Decision 9): a named amount on the Money total of
-- an Event (channel_id NULL) or of one Channel. Not an incentive, but owned like
-- one (ADR-0012): a Channel milestone belongs to its Channel's Event.

-- CreateTable
CREATE TABLE "Milestone" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "event_id" TEXT NOT NULL,
    "channel_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "Milestone_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "Event" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Milestone_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "Channel" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "Milestone_event_id_channel_id_idx" ON "Milestone"("event_id", "channel_id");

CREATE TRIGGER "Milestone_event_matches_channel_insert"
BEFORE INSERT ON "Milestone"
WHEN NEW."channel_id" IS NOT NULL
  AND NEW."event_id" IS NOT (SELECT "event_id" FROM "Channel" WHERE "id" = NEW."channel_id")
BEGIN
  SELECT RAISE(ABORT, 'event_id must be the Event of channel_id');
END;
CREATE TRIGGER "Milestone_event_matches_channel_update"
BEFORE UPDATE OF "channel_id", "event_id" ON "Milestone"
WHEN NEW."channel_id" IS NOT NULL
  AND NEW."event_id" IS NOT (SELECT "event_id" FROM "Channel" WHERE "id" = NEW."channel_id")
BEGIN
  SELECT RAISE(ABORT, 'event_id must be the Event of channel_id');
END;

DROP TRIGGER "Channel_keeps_event_with_incentives";
CREATE TRIGGER "Channel_keeps_event_with_incentives"
BEFORE UPDATE OF "event_id" ON "Channel"
WHEN NEW."event_id" IS NOT OLD."event_id" AND (
  EXISTS (SELECT 1 FROM "Reward" WHERE "channel_id" = OLD."id") OR
  EXISTS (SELECT 1 FROM "Poll" WHERE "channel_id" = OLD."id") OR
  EXISTS (SELECT 1 FROM "FundGoal" WHERE "channel_id" = OLD."id") OR
  EXISTS (SELECT 1 FROM "Auction" WHERE "channel_id" = OLD."id") OR
  EXISTS (SELECT 1 FROM "Milestone" WHERE "channel_id" = OLD."id")
)
BEGIN
  SELECT RAISE(ABORT, 'A Channel with incentives cannot move to another Event');
END;
