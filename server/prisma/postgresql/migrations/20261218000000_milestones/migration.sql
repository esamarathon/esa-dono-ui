-- Milestones (#499, ADR-0014 Decision 9): a named amount on the Money total of
-- an Event (channel_id NULL) or of one Channel. Not an incentive, but owned like
-- one (ADR-0012): a Channel milestone belongs to its Channel's Event.

-- CreateTable
CREATE TABLE "Milestone" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "event_id" TEXT NOT NULL,
    "channel_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Milestone_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Milestone_event_id_channel_id_idx" ON "Milestone"("event_id", "channel_id");

-- AddForeignKey
ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "Channel"("id") ON DELETE SET NULL ON UPDATE CASCADE;


CREATE TRIGGER "Milestone_event_matches_channel_insert"
BEFORE INSERT ON "Milestone"
FOR EACH ROW EXECUTE FUNCTION "incentive_event_matches_channel"();
CREATE TRIGGER "Milestone_event_matches_channel_update"
BEFORE UPDATE OF "channel_id", "event_id" ON "Milestone"
FOR EACH ROW EXECUTE FUNCTION "incentive_event_matches_channel"();

CREATE OR REPLACE FUNCTION "channel_keeps_event_with_incentives"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."event_id" IS DISTINCT FROM OLD."event_id" AND (
        EXISTS (SELECT 1 FROM "Reward" WHERE "channel_id" = OLD."id") OR
        EXISTS (SELECT 1 FROM "Poll" WHERE "channel_id" = OLD."id") OR
        EXISTS (SELECT 1 FROM "FundGoal" WHERE "channel_id" = OLD."id") OR
        EXISTS (SELECT 1 FROM "Auction" WHERE "channel_id" = OLD."id") OR
        EXISTS (SELECT 1 FROM "Milestone" WHERE "channel_id" = OLD."id")
    ) THEN
        RAISE EXCEPTION 'A Channel with incentives cannot move to another Event'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
