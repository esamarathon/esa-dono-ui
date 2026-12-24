# ADR-0016: Service Tokens with Permission Scopes

**Date:** 2026-12-23

**Status:** Accepted

**Related:** [ADR-0003](0003-unify-auth-on-donor-token-and-role.md) (donor token and role), [ADR-0004](0004-bearer-token-transport-and-credential-holding.md) (Bearer transport, credential holding), [ADR-0007](0007-webhook-delivery-semantics.md) (single process, in-memory state), `CONTEXT.md` (**Service token**, **Scope**, **Operational key**, **Magic token**), `docs/api-consumers.md`, `docs/environment-variables.md`

## Context

Four environment keys are the entire machine-facing credential set: `ADMIN_API_KEY` (`key_admin_`), `MODERATOR_API_KEY` (`key_mod_`), `METRICS_API_KEY` (`key_metrics_`) and `FEED_API_KEY` (`key_feed_`). Each is one shared secret per class, and each class is a whole router or a whole read surface.

What that costs today:

- **No least privilege.** `key_admin_` opens every `/admin/*` route. `staging/reconcile.py` and `scripts/e2e-*.ts` need a handful of them — simulate a donation, read a donation, check Stripe — and thereby hold donor CRUD, balance adjustment, role changes and Destination secret rotation as well.
- **No identity.** Every holder of a class is indistinguishable. There is no name, no owner, no last-used time; a log line says "the admin key" and nothing more.
- **No revocation.** Rotating a key is an environment edit plus a restart, it invalidates every other consumer of that class at the same moment, and nothing records which of them was the problem.
- **No expiry.**
- **The class boundary is a hand-applied patch, not a permission model.** `key_metrics_` and `key_feed_` exist because lending `key_admin_` to an overlay or a scraper would over-grant; the same argument has now been made twice by hand, and the third consumer has no such patch available.
- **Donor tokens cannot serve this.** They are DB-backed with per-request role resolution (ADR-0003), but they are a human credential: a **Donor** identity, a Wallet, pledge and claim surfaces. Reusing one for a machine attaches a person to a script and opens donor-only routes.

Enforcement is router-level (`router.use(adminAuth)`, `router.use(moderatorAuth)`) plus the two dedicated env-key middlewares; there is no scope concept anywhere in the code. One invariant constrains the design: the moderator routes never return donor email, and only `server/routes/admin.ts` may. A scope vocabulary must not let one name authorize both.

## Decision

**A machine consumer authenticates with a named, revocable, scoped Service token.**

1. **Shape and secret handling.** A Service token is a row with a name, a fixed scope set, an optional expiry, the issuing admin, `last_used_at` and `revoked_at`. The secret is stored hashed (SHA-256 over a high-entropy random value) and disclosed once on create and once on rotate — the same one-time revelation a **Destination** secret already uses (#127). The wire format is `svc_<id>_<secret>`: the id turns verification into one index hit and makes revocation immediate, and a malformed `svc_` credential is a plain 401, never a donor-token lookup. **Rotation** replaces the secret on the same row and invalidates the old value at once.
2. **Scopes are `<surface>:<resource>`** — `admin:donations`, `moderator:donations`, `feed:read`, `metrics:read`. The surface prefix makes the PII boundary structural: no scope name can be read as permission for both the admin and the moderator route of the same resource. There are no wildcards; a token carries an explicit list, and the set is enumerated in `docs/architecture.md`.
3. **Permissions are immutable.** Scopes cannot be edited after issue; changing them means **revoke + create**. Rotation changes the secret only.
4. **Minting is ADMIN-only, and no token mints a token.** The token-management routes accept an ADMIN donor session or `key_admin_`, never a Service token; there is no `admin:tokens` scope. A least-privilege credential must not be able to widen itself.
5. **Operational keys stay, as break-glass.** `key_admin_`/`key_mod_`/`key_metrics_`/`key_feed_` keep working and grant their class's full permission. They bootstrap a deployment before any token exists and recover one whose token table is unusable. Once a Service token exists for a surface, an unset env key no longer disables that surface.
6. **Route scopes only.** No Event or Channel binding in v1. Every read surface in question already takes the Event or Channel as a parameter, so a data-bound token would duplicate a filter rather than enforce a boundary; the column comes when a consumer needs isolation.
7. **Rate limiting is unchanged.** Service tokens stay inside the per-IP global limit. No per-token bucket and no exemption — a runaway consumer tripping the limit is the wanted behaviour.
8. **Audit without turning reads into writes.** `created_by`, `revoked_by`, `last_used_at` written at most once per 60 s per token, and token id + name on the request log and the active span. The secret appears in neither. `req.donor` stays unset: a Service token is not a **Donor**.

## Considered Options

- **Coarse scopes matching the four keys** (`admin`, `moderator`, `metrics`, `feed`). Rejected: it adds storage and revocation without adding least privilege — the exact gap the two dedicated keys were invented to patch.
- **Resource:action scopes** (`donations:read`, `donations:write`). Rejected because a resource name cannot express the PII boundary between the admin and moderator donations routes: a shared `donations:read` either under-grants the admin route or over-grants the moderator one, and the next fix is to widen it. A `:write` action split is deferred and additive.
- **Wildcards** (`admin:*`, `*`). Rejected: a wildcard silently widens when a resource is added, so a stored token's meaning changes without any write.
- **Editing scopes in place.** Rejected: a live credential gains permission with no re-disclosure and no rotation, and the audit trail can no longer answer what a token could do at a point in time.
- **Reusing the donor magic token with a machine identity.** Rejected: it reaches donor-only surfaces (Wallet, pledges, claims) and attaches a person to a script.
- **Event- or Channel-bound tokens.** Deferred, not rejected: it needs a consumer that actually requires isolation.
- **Per-token rate limits.** Deferred: the per-IP limit already bounds a runaway consumer, and ADR-0007's single-process assumption keeps an in-memory bucket available later.
- **Status quo, keys only.** Rejected: no least privilege, no revocation without a restart, no record of who called.

## Consequences

- New Prisma model with migrations in **both** provider histories (`docs/database.md`), a credential case in `server/lib/authHeader.ts`, a scope-requirement middleware on each gated route, and a test that walks the Express router stack and fails any gated route that declares no scope.
- Admin CRUD (`GET`/`POST /api/admin/tokens`, `POST /api/admin/tokens/:id/revoke`, `POST /api/admin/tokens/:id/rotate`) and an admin page with a one-time reveal, with `server/openapi.yaml` entries — the coverage test is exact and two-way.
- Docs move with the code: `docs/architecture.md` (auth and the scope list), `docs/environment-variables.md` (the keys become break-glass), `docs/api-consumers.md` (which consumer holds which scope), `docs/webhooks-and-metrics.md` and `docs/outbound-events.md` (metrics and feed tokens).
- A compromised consumer credential is now namable and revocable without disturbing any other consumer. Losing a token secret is unrecoverable by design; rotation is the answer.
- The operational keys remain a wholesale bypass of every scope, which is what break-glass means. Retiring them is a later, separate decision.
