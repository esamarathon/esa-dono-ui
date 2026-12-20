-- Rename the goal catalog to the target vocabulary everywhere it is stored (#510).
ALTER TABLE "FundGoal" RENAME TO "FundTarget";
ALTER TABLE "ChannelDefaultGoal" RENAME TO "ChannelDefaultTarget";
ALTER TABLE "FundContribution" RENAME COLUMN "goal_id" TO "target_id";
ALTER TABLE "ChannelDefaultTarget" RENAME COLUMN "goal_id" TO "target_id";

UPDATE "PledgeItem" SET "kind" = 'TARGET' WHERE "kind" = 'GOAL';
UPDATE "FeatureFlag" SET "name" = 'auto-target-fallback' WHERE "name" = 'auto-goal-fallback';

-- The origin check names the category value: swap it around the data update.
ALTER TABLE "PoolCredit" DROP CONSTRAINT "PoolCredit_origin_check";
UPDATE "PoolCredit" SET "category" = 'target' WHERE "category" = 'goal';
ALTER TABLE "PoolCredit" ADD CONSTRAINT "PoolCredit_origin_check" CHECK (
  ("category" = 'reward' AND "source_claim_id" IS NOT NULL AND "source_vote_id" IS NULL AND "source_contribution_id" IS NULL) OR
  ("category" = 'poll' AND "source_vote_id" IS NOT NULL AND "source_claim_id" IS NULL AND "source_contribution_id" IS NULL) OR
  ("category" = 'target' AND "source_contribution_id" IS NOT NULL AND "source_claim_id" IS NULL AND "source_vote_id" IS NULL)
);

-- PostgreSQL does not rewrite function bodies on RENAME: restate the guard
-- trigger that names the table (original: milestones migration).
CREATE OR REPLACE FUNCTION "channel_keeps_event_with_incentives"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."event_id" IS DISTINCT FROM OLD."event_id" AND (
        EXISTS (SELECT 1 FROM "Reward" WHERE "channel_id" = OLD."id") OR
        EXISTS (SELECT 1 FROM "Poll" WHERE "channel_id" = OLD."id") OR
        EXISTS (SELECT 1 FROM "FundTarget" WHERE "channel_id" = OLD."id") OR
        EXISTS (SELECT 1 FROM "Auction" WHERE "channel_id" = OLD."id") OR
        EXISTS (SELECT 1 FROM "Milestone" WHERE "channel_id" = OLD."id")
    ) THEN
        RAISE EXCEPTION 'A Channel with incentives cannot move to another Event'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
