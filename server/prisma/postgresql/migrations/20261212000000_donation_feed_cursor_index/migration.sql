-- Donation feed keyset (#118): the feed pages Donations in (created_at, id)
-- order after an opaque cursor, so the scan needs this index.

-- CreateIndex
CREATE INDEX "Donation_created_at_id_idx" ON "Donation"("created_at", "id");
