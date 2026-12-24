-- Service tokens (#561, ADR-0016): named, scoped, revocable machine credentials
-- (CONTEXT.md **Service token**). The wire value is `svc_<id>_<secret>`; the
-- secret is disclosed once at create and once at rotate and is stored hashed
-- (SHA-256 hex over the raw secret). `scopes` is a JSON string of
-- `<surface>:<resource>` names and is immutable after issue — a change is
-- revoke + create (ADR-0016).

-- CreateTable
CREATE TABLE "ServiceToken" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "scopes" TEXT NOT NULL DEFAULT '[]',
    "expires_at" TIMESTAMP(3),
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "revoked_by" TEXT,

    CONSTRAINT "ServiceToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ServiceToken_name_key" ON "ServiceToken"("name");
