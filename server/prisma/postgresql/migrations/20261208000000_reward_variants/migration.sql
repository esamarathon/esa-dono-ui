-- Reward variants (#67): per-reward option sets (size/color) as distinct draft
-- pledge lines with per-variant stock sub-caps layered on the shared Reward
-- pool, and per-donation/per-account quantity caps on Reward. Variant-less
-- rewards keep today's behavior (variant_id NULL end to end).

-- CreateTable
CREATE TABLE "RewardVariant" (
    "id" TEXT NOT NULL,
    "reward_id" TEXT NOT NULL,
    "options" TEXT NOT NULL,
    "options_key" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "quantity_total" INTEGER,
    "quantity_claimed" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RewardVariant_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Reward" ADD COLUMN "option_sets" TEXT;
ALTER TABLE "Reward" ADD COLUMN "max_per_donation" INTEGER;
ALTER TABLE "Reward" ADD COLUMN "max_per_account" INTEGER;
ALTER TABLE "PledgeItem" ADD COLUMN "variant_id" TEXT;
ALTER TABLE "RewardClaim" ADD COLUMN "variant_id" TEXT;

-- AddForeignKey
ALTER TABLE "RewardVariant" ADD CONSTRAINT "RewardVariant_reward_id_fkey" FOREIGN KEY ("reward_id") REFERENCES "Reward"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PledgeItem" ADD CONSTRAINT "PledgeItem_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "RewardVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RewardClaim" ADD CONSTRAINT "RewardClaim_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "RewardVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateIndex
CREATE UNIQUE INDEX "RewardVariant_reward_id_options_key_key" ON "RewardVariant"("reward_id", "options_key");

-- CreateIndex
CREATE INDEX "RewardClaim_donor_id_reward_id_variant_id_idx" ON "RewardClaim"("donor_id", "reward_id", "variant_id");
