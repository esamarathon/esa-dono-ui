-- Browser sessions, separate from the emailed sign-in link (ADR 0004). The cookie
-- holds a random token; only its SHA-256 hex is stored. Cookies from before this
-- migration hold a link token, match no row, and so end here.

-- CreateTable
CREATE TABLE "DonorSession" (
    "id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "donor_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DonorSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DonorSession_token_hash_key" ON "DonorSession"("token_hash");

-- CreateIndex
CREATE INDEX "DonorSession_donor_id_idx" ON "DonorSession"("donor_id");

-- AddForeignKey
ALTER TABLE "DonorSession" ADD CONSTRAINT "DonorSession_donor_id_fkey" FOREIGN KEY ("donor_id") REFERENCES "Donor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
