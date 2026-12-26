# AGENTS.md

Instructions for coding agents working in this repository. `CLAUDE.md` only imports this file.

## Commands

```bash
# Install dependencies (root, installs all workspaces)
npm install

# Run dev (server :3001 + client :5173 via concurrently)
npm run dev

# Build client only
npm run build

# Generate both clients; deploy migrations selected by DATABASE_URL
npm run db:generate --workspace server
npm run db:migrate --workspace server
# Model changes need migrations in BOTH provider histories; see docs/database.md.

# DB seed (creates dev moderator/admin accounts; the API-key banner only with
# SEED_KEY_BANNER=true outside production — see docs/local-development.md)
cd server && npx prisma db seed

# DB studio
cd server && npx prisma studio

# Prepare a release on the dev→main PR (version bump + changelog section)
npm run release -- 0.5.0
# Verify version fields + changelog (CI runs this on every PR)
npm run release -- --check

# Typecheck (tsc --noEmit per workspace)
npm run typecheck

# Lint and format check (CI enforces both; the pre-commit hook fixes staged files)
npm run lint
npm run format:check

# Tests (vitest, per-workspace configs — run from root)
npm run test:ci          # lint-free CI run (junit reporter)
npm test                 # all workspace tests
npm run test --workspace server   # server only
npm run test --workspace client   # client only
```

Note: run tests via the npm scripts above (per-workspace vitest configs). Running
`npx vitest` from the repo root uses the wrong environment and will fail.

## Language / TypeScript

The codebase is **TypeScript (strict)** across both workspaces (see
`docs/adr/0001-typescript-for-frontend-and-backend.md`). The rules that change how you write a
line of code:

- **Server** runs `.ts` directly via **`tsx`** — no build step; `npm run typecheck` is `tsc --noEmit`.
  NodeNext ESM: relative imports **keep the `.js` extension** even though sources are `.ts`.
- **Client** is compiled by Vite (`react-jsx`, `bundler` resolution) — relative imports are
  **extensionless**.
- **`packages/shared`** (`@dono/shared`) holds cross-cutting types consumed by both sides.

Tooling detail (config files, `allowJs`, the single remaining `.js` file): `docs/architecture.md`
§ Language / TypeScript.

## Docker

Full guide (local stack, smoke test, publishing): `docs/deployment.md`. Image and publish
details: `docs/architecture.md` § Container images.

Behind an external proxy (Caddy, a TLS terminator, a load balancer), set **`TRUST_PROXY=2`**
(one more per extra proxy), or every visitor shares one rate-limit bucket (#140).

## Vocabulary

Read `CONTEXT.md` before naming anything. **Event** means the charity event (a marathon or
a one-day stream event). A notification sent to a Destination is a **webhook message** —
not an "event". Webhook code under `server/services/webhooks/` uses "message"
(`WebhookDestination`, `WebhookDelivery`, `message_type`, `emitWebhookMessage`); an ESLint
warning flags new `Event`-named identifiers there. The wire keeps "event" where it is an
external contract (`X-Webhook-Event`, `x-webhook-event`, admin API `event_types`,
delivery-log `event_type`). See `docs/adr/0006-webhook-vocabulary.md`.

## Invariants

Each of these has broken before or breaks silently. Detail: `docs/architecture.md`.

- The Stripe webhook route is mounted **before** `express.json()`: it needs the raw body for
  signature verification (`server/index.ts`).
- Inside a Prisma transaction, use the **`tx` client**. Use `createDatabaseClient()` for
  additional clients: it selects the connector and serializes transactions before reads
  (SQLite write lock / PostgreSQL advisory lock). A global query inside a SQLite
  transaction waits for itself (`connection_limit=1`, ADR-0007).
- Webhook messages are emitted only through `withWebhooks(fn)`
  (`server/services/webhooks/outbox.ts`), so they commit or roll back with the change.
- **Moderator routes never return donor email.** Only `server/routes/admin.ts` may. See the
  invariant comment at the top of `server/routes/moderator.ts` and
  `server/test/routes/moderator-donor-email.test.ts`.
- Roles are never granted by donating. Allowlist roles (`ADMIN_EMAILS`/`MODERATOR_EMAILS`) need
  `Donor.email_verified` (`server/lib/roles.ts`).
- Money is integer cents. Money totals count `COMPLETED` and `REFUNDED` donations through
  `server/lib/donationTotals.ts`; incentive totals are never money totals.
- Balance changes go through the `tx`-aware helpers in `server/services/spend.ts`.
- `RewardClaim.claim_data` is a JSON string (SQLite has no JSON column).
- Every pledge routes to exactly one active Channel; a donation is never reassigned (409).
  A slug cannot change while its Event or Channel is active.

## Where to look

- `docs/architecture.md`: server, auth and roles, Stripe webhook flow, pledge flow, Events and
  Channels, client, database, OpenTelemetry, container images.
- `docs/environment-variables.md`: every environment variable.
- `docs/local-development.md`: bootstrap and the dev seed (accounts and the API-key banner).
- `docs/simulating-donations.md`: simulate donations, record external donations (#62), the
  seeded simulator.
- `docs/admin-packing-list.md`: how staff read a parcel out of Stripe — the
  `export:warehouse` script and the Dashboard route.
- `docs/outbound-events.md` and `docs/webhooks-and-metrics.md`: webhook messages, consumer setup,
  metrics.
- `docs/api-consumers.md`: callers of this API in sibling repos. Check it before changing an
  endpoint or a response field.
- `tests/e2e-harness/`: the tracked sandbox stack, runner scripts and incentive matrix;
  `staging/` holds the staging-host deployment and probes; `tests/e2e/` is the manual Compose
  form of the same stack.
- `server/openapi.yaml` + `server/test/openapi-coverage.test.ts`: a new or changed server
  route needs a matching OpenAPI entry; the test enforces exact two-way parity.

## Agent skills

### Issue tracker

Issues and PRDs live as GitHub issues in `esamarathon/esa-dono-ui` (`origin`) — managed via the `gh -R esamarathon/esa-dono-ui` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles mapped to default label strings (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Release flow

`dev` accumulates bullets under `## [Unreleased]` in `CHANGELOG.md` (per-PR, CI-enforced;
`no-changelog` label exempts). The `dev` → `main` merge is the release gate: `npm run
release` bumps all six version fields and turns Unreleased into a dated `## [x.y.z]`
section; CI refuses the merge otherwise. Dependency patch PRs automerge into `dev`
without version bumps. See `docs/agents/release.md`.

### Domain docs

Single-context repo: `CONTEXT.md` + `docs/adr/` at the root. See `docs/agents/domain.md`.

### Crew Corner import

`npm run import:crew-corner --workspace server` imports an Event and its
incentive proposals from Crew Corner. The operating procedure is
`.agents/skills/crew-corner-import/SKILL.md` (fires on "import from Crew Corner",
new dono Event setup, or re-syncing the imported incentives).
