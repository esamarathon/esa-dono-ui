PRAGMA foreign_keys=OFF;
-- One transaction: a failure part-way leaves the database untouched and the
-- migration can simply be retried (foreign keys must be off before BEGIN).
BEGIN IMMEDIATE;
-- Rename the goal catalog to the target vocabulary everywhere it is stored (#510).
ALTER TABLE "FundGoal" RENAME TO "FundTarget";
ALTER TABLE "ChannelDefaultGoal" RENAME TO "ChannelDefaultTarget";
ALTER TABLE "FundContribution" RENAME COLUMN "goal_id" TO "target_id";
ALTER TABLE "ChannelDefaultTarget" RENAME COLUMN "goal_id" TO "target_id";
DROP INDEX "ChannelDefaultGoal_channel_id_position_key";
CREATE UNIQUE INDEX "ChannelDefaultTarget_channel_id_position_key" ON "ChannelDefaultTarget"("channel_id", "position");
-- The FundGoal_event_matches_channel_* trigger names are kept on purpose: the
-- table rename already rewrote their bodies, and Prisma does not model triggers.

UPDATE "PledgeItem" SET "kind" = 'TARGET' WHERE "kind" = 'GOAL';
UPDATE "FeatureFlag"
SET "name" = 'auto-target-fallback',
    "description" = 'Automatic target fallback past the Default target lists: target-Pool money continues to the eligible target closest to completion, own Channel targets first, then shared targets. Off leaves that money Unused pool money for a moderator to assign.'
WHERE "name" = 'auto-goal-fallback';

-- SQLite cannot drop a CHECK constraint: rebuild PoolCredit so its origin check
-- accepts the renamed category value (DDL copied from pooled_accounting).
CREATE TABLE "new_PoolCredit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "donation_id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "remaining_cents" INTEGER NOT NULL,
    "source_claim_id" TEXT,
    "source_vote_id" TEXT,
    "source_contribution_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" TEXT NOT NULL,
    "cleared_at" DATETIME,
    "cleared_by" TEXT,
    CONSTRAINT "PoolCredit_donation_id_fkey" FOREIGN KEY ("donation_id") REFERENCES "Donation" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PoolCredit_source_claim_id_fkey" FOREIGN KEY ("source_claim_id") REFERENCES "RewardClaim" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PoolCredit_source_vote_id_fkey" FOREIGN KEY ("source_vote_id") REFERENCES "PollVote" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PoolCredit_source_contribution_id_fkey" FOREIGN KEY ("source_contribution_id") REFERENCES "FundContribution" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PoolCredit_amount_check" CHECK ("amount_cents" > 0 AND "remaining_cents" >= 0 AND "remaining_cents" <= "amount_cents"),
    CONSTRAINT "PoolCredit_origin_check" CHECK (
      ("category" = 'reward' AND "source_claim_id" IS NOT NULL AND "source_vote_id" IS NULL AND "source_contribution_id" IS NULL) OR
      ("category" = 'poll' AND "source_vote_id" IS NOT NULL AND "source_claim_id" IS NULL AND "source_contribution_id" IS NULL) OR
      ("category" = 'target' AND "source_contribution_id" IS NOT NULL AND "source_claim_id" IS NULL AND "source_vote_id" IS NULL)
    
    )
);

INSERT INTO "new_PoolCredit" ("id", "donation_id", "category", "amount_cents", "remaining_cents", "source_claim_id", "source_vote_id", "source_contribution_id", "created_at", "created_by", "cleared_at", "cleared_by")
SELECT "id", "donation_id", CASE "category" WHEN 'goal' THEN 'target' ELSE "category" END, "amount_cents", "remaining_cents", "source_claim_id", "source_vote_id", "source_contribution_id", "created_at", "created_by", "cleared_at", "cleared_by" FROM "PoolCredit";

CREATE TABLE "new_PoolCreditRedemption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "credit_id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "reduced_cents" INTEGER NOT NULL DEFAULT 0,
    "claim_id" TEXT,
    "vote_id" TEXT,
    "contribution_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PoolCreditRedemption_target_check" CHECK (
      "amount_cents" > 0 AND (("claim_id" IS NOT NULL) + ("vote_id" IS NOT NULL) + ("contribution_id" IS NOT NULL)) = 1
    ),
    CONSTRAINT "PoolCreditRedemption_reduced_check" CHECK ("reduced_cents" >= 0 AND "reduced_cents" <= "amount_cents"),
    CONSTRAINT "PoolCreditRedemption_credit_id_fkey" FOREIGN KEY ("credit_id") REFERENCES "PoolCredit" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PoolCreditRedemption_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "PoolCreditBatch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PoolCreditRedemption_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "RewardClaim" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PoolCreditRedemption_vote_id_fkey" FOREIGN KEY ("vote_id") REFERENCES "PollVote" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PoolCreditRedemption_contribution_id_fkey" FOREIGN KEY ("contribution_id") REFERENCES "FundContribution" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

INSERT INTO "new_PoolCreditRedemption" ("id", "credit_id", "batch_id", "amount_cents", "reduced_cents", "claim_id", "vote_id", "contribution_id", "created_at")
SELECT "id", "credit_id", "batch_id", "amount_cents", "reduced_cents", "claim_id", "vote_id", "contribution_id", "created_at" FROM "PoolCreditRedemption";

DROP TABLE "PoolCreditRedemption";
DROP TABLE "PoolCredit";
ALTER TABLE "new_PoolCredit" RENAME TO "PoolCredit";
ALTER TABLE "new_PoolCreditRedemption" RENAME TO "PoolCreditRedemption";
CREATE INDEX "PoolCredit_donation_id_category_idx" ON "PoolCredit"("donation_id", "category");
CREATE UNIQUE INDEX "PoolCredit_source_claim_id_key" ON "PoolCredit"("source_claim_id");
CREATE UNIQUE INDEX "PoolCredit_source_vote_id_key" ON "PoolCredit"("source_vote_id");
CREATE UNIQUE INDEX "PoolCredit_source_contribution_id_key" ON "PoolCredit"("source_contribution_id");
CREATE INDEX "PoolCreditRedemption_credit_id_idx" ON "PoolCreditRedemption"("credit_id");
CREATE INDEX "PoolCreditRedemption_batch_id_idx" ON "PoolCreditRedemption"("batch_id");
CREATE INDEX "PoolCreditRedemption_claim_id_idx" ON "PoolCreditRedemption"("claim_id");
CREATE INDEX "PoolCreditRedemption_vote_id_idx" ON "PoolCreditRedemption"("vote_id");
CREATE INDEX "PoolCreditRedemption_contribution_id_idx" ON "PoolCreditRedemption"("contribution_id");

COMMIT;
PRAGMA foreign_keys=ON;
