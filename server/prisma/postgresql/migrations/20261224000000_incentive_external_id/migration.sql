-- Import provenance for incentives (server/scripts/crew-corner-import.ts):
-- the external source identity, e.g. "crew-corner:incentive:12" (same
-- convention as Donation.external_id). Null for hand-made rows; the importer
-- updates only rows it stamped. PostgreSQL treats NULLs as distinct in a unique
-- index, so unlimited hand-made rows stay possible.

-- AlterTable
ALTER TABLE "Reward" ADD COLUMN "external_id" TEXT;
ALTER TABLE "Poll" ADD COLUMN "external_id" TEXT;
ALTER TABLE "FundTarget" ADD COLUMN "external_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Reward_external_id_key" ON "Reward"("external_id");
CREATE UNIQUE INDEX "Poll_external_id_key" ON "Poll"("external_id");
CREATE UNIQUE INDEX "FundTarget_external_id_key" ON "FundTarget"("external_id");
