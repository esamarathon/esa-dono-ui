-- Service tokens (#561, ADR-0016): named, scoped, revocable machine credentials
-- (CONTEXT.md **Service token**). The wire value is `svc_<id>_<secret>`; the
-- secret is disclosed once at create and once at rotate and is stored hashed
-- (SHA-256 hex over the raw secret). `scopes` is a JSON string of
-- `<surface>:<resource>` names (SQLite has no JSON column) and is immutable
-- after issue — a change is revoke + create (ADR-0016).

-- CreateTable
CREATE TABLE "ServiceToken" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "scopes" TEXT NOT NULL DEFAULT '[]',
    "expires_at" DATETIME,
    "created_by" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" DATETIME,
    "revoked_at" DATETIME,
    "revoked_by" TEXT
);

-- CreateIndex
CREATE UNIQUE INDEX "ServiceToken_name_key" ON "ServiceToken"("name");
