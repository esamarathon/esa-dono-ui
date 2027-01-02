# Simulating Donations / Recording a Real External Donation

Four methods for testing without real money, plus recording donations actually received outside Stripe (e.g. at an external event/platform — #62):

## Option A — Admin UI

Visit `/admin/simulate` (nav label "add donation"), fill in donor email + amount, click "Add Donation". Copy the generated magic link to access the donor wallet. To record a real donation received externally, also set an **external reference** (the source platform's own transaction id — used for dedup/traceability, must be unique) and a **date received** (backdates `Donation.created_at`; defaults to now).

## Option B — curl (direct webhook POST)

On a disposable local backend only, when `STRIPE_WEBHOOK_SECRET` is unset, HMAC
verification is skipped (never with `NODE_ENV=production`, so not in the Compose stack). A completed notification still needs `status: complete` and
`payment_status: paid`; the message type alone is not proof of payment:

```bash
curl -X POST http://localhost:3001/api/webhooks/stripe \
  -H "Content-Type: application/json" \
  -d '{"type":"checkout.session.completed","data":{"object":{"id":"cs_test_123","status":"complete","payment_status":"paid","amount_total":1000,"total_details":{"amount_shipping":0},"customer_details":{"email":"test@example.com","name":"Test"}}}}'
```

This tokenless example creates a legacy donation without Pools. It does not exercise
Stripe or pooled checkout: a pooled webhook must name the exact persisted Session and
pledge token. Use the admin simulated-intake boundary below for pooled fixtures, not
fabricated unbound Stripe Sessions.

## Option C — Admin API

```bash
curl -X POST http://localhost:3001/api/admin/simulate-donation \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer key_admin_change-me" \
  -d '{"email":"test@example.com","amount_cents":1000}'

# Recording a real donation received externally — external_id/occurred_at/
# channel_id are all optional. external_id must be unique (409 on reuse).
# channel_id is a Channel's UUID (GET /api/channels lists them with their slug).
# `prisma db seed` creates one active Event with a primary Channel, so a dev
# database always has at least one Channel to use here.
curl -X POST http://localhost:3001/api/admin/simulate-donation \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer key_admin_change-me" \
  -d '{"email":"test@example.com","amount_cents":2500,"external_id":"hekathon-12345","occurred_at":"2026-01-15T12:00:00.000Z"}'
```

Without a pledge token this is a **legacy/admin donation**: the amount is new money
and becomes available Wallet credit; it does not create Pools. To fulfill a pooled
pledge through this testing boundary, first confirm `/api/pledge` with
`pledge_amount_cents`, `draft_id`, `plan` from `@dono/shared` `planPledge`, `channel_id`
and `items`, then pass its token and **confirmed new money** to `simulate-donation`.
A Stripe webhook receives gross `amount_total` plus `amount_shipping`; intake records
the shipping separately. Wallet-only pooled pledges add $0 money, consume their held
funding and create no new Wallet credit. Incentive allocations can exceed the money
amount across independent categories; never sum them as money.

Returns `{ success: true, token, donor }`. Build a magic link: `http://localhost:5173/api/auth/magic?token=<token>` (opens the wallet, which asks to confirm the account). Pass `"send_email": false` for synthetic donors with undeliverable addresses (e.g. the seeded simulator's `@demo.test` mailboxes) to skip the magic-link email and its bounces; the token is still returned.

## Option D — Seeded platform simulator (bulk, reproducible)

For behavioral/bug-hunting runs against the resettable demo site — many donations and incentive selections in one go, replayable from a seed. See [wayfinder map #30](https://github.com/Codescales/esa-dono-ui/issues/30) for the design decisions.

```bash
# Inspect what a seed generates, offline, no server needed:
npx tsx server/scripts/simulate.ts --seed bug-repro-tuesday --events 50 --dry-run

# Run it for real against a local server:
ADMIN_API_KEY=change-me npx tsx server/scripts/simulate.ts \
  --seed bug-repro-tuesday --events 200 --rate 2/s

# Replay a prior run's exact decision log (flags any outcome divergence):
npx tsx server/scripts/simulate.ts --replay sim-runs/<runId>/decisions.jsonl
```

Key flags: `--seed` (int or string; the repro handle), `--events`/`--duration` (stopping condition), `--rate` (mean events/sec, e.g. `2/s`), `--base-url`, `--admin-key` (or `ADMIN_API_KEY` env), `--run-id` (donor-email isolation namespace, auto-generated if omitted), `--donors`, `--out` (default `./sim-runs/<runId>/`), `--dry-run`, `--verbose`.

Each run writes `decisions.jsonl` (the reproducible intent log), `outcomes.jsonl` (observed server responses, keyed by `seq`), and `manifest.json` (seed, simVersion, args, git SHA) under `--out`.

**V2 behavior:** donors have seeded activity levels, spend preferences, names, and preferred channels. Their first action is always a donation; subsequent visits have a `--repeat-donation-chance` (default `0.3`, range `0`–`1`). Amounts mix popular round values with cent-level variation. Pledges contain 1–4 channel-compatible items, with reward quantities of 1–3; comments vary in presence and length. A reward line on a variant reward (#67) picks one variant and sends it as `variant_id`, so variants are exercised as distinct claim lines and the quantity caps are hit naturally. Physical rewards are excluded from pledges and direct Wallet claims because they need a Stripe checkout. Wallet sufficiency is not guaranteed: rejected spends remain useful outcomes. Discovery catalogs only incentives that can still accept money — a sold-out reward (or one whose variant sub-caps are all exhausted), a completed target, an ended or disabled poll is skipped — so a long-lived demo does not re-pick items the server will always reject; items discovered as open can still close mid-run. Refs stay numbered from the raw endpoint lists, so closing one item does not re-point a replayed decision log.

**Pooled executor (#185):** it reads the actual `/api/donor` Wallet balance and live reward
prices/types, computes the same pure shared plan as the server, and posts amount, plan
and a stable run/donor/sequence draft id. An explicit `params.pledgeAmountCents` sets D;
older logs without it use the smallest independent Pools that fit their selections,
not the old cart sum. An empty selection set is a valid message-only pledge. Acceptance
is checked by `GET /api/pledge/:token` (`POOLED` + `FULFILLED`), never by obsolete
`total_cents`/discount fields or a zero-charge estimate. A 409 review is confirmed once:
the review's plan can differ from the pure shared one (auto-allocation to the Channel's
Default target list is not part of `planPledge`), and "Confirm the corrected review" is
the protocol the API itself names. The correction is recorded on the outcome as `plan
corrected by review`, so the drift stays visible instead of ending the pledge; a 409
without a corrected plan is still a rejection. A pledge that needs new money is paid like Option C: the
executor posts its confirmed `new_money_cents` and pledge token to `simulate-donation`,
so it becomes one donation with its incentive lines. It never completes a Stripe
payment, but `/api/pledge` still creates a Checkout Session when Stripe is configured.
It never releases Wallet holds.
Run only against an explicitly owned test/demo target. The complete release, coordinated
callers and consumer acceptance are separate gates in `docs/deployment.md`; a simulator
run is not Stripe, browser or combined-consumer runtime proof.

`--traffic phased` (default) adds seeded quiet/normal/busy periods; `--traffic steady` retains constant-rate exponential delays. The phases are normalized to preserve the expected mean waiting time specified by `--rate`. Execution remains serial, so HTTP latency adds to run duration. Changing traffic mode does not change the non-timing decisions.

The same seed **and inputs/catalog** reproduce a V2 decision log. V1 logs still replay via `--replay`; regenerating an old seed with V2 intentionally produces different decisions. Transport errors, HTTP 5xx responses, and replay divergences cause a nonzero exit status.

**Known limitation**: auction bids require a donor with a verified email, which no admin API can set — bids are attempted for coverage but expected to be rejected with 403 (logged as an expected note, not a failure).

To reset the demo to a clean baseline before/after simulation runs: `DEMO_RESET_ALLOWED=1 ./scripts/reset-demo.sh` (destroys and recreates the DB volume, then re-seeds via `seed-dev.sh`; feature-flag toggles, non-demo users, the feedback queue and Service tokens are preserved across it — see `docs/STAGING_SEED.md` § Preserved state). Falls back to seeding via a throwaway container on the backend's own Docker network when the backend has no host port mapping (e.g. behind a reverse proxy with no published ports).

### Scheduled runs on a deployed host

For a container deployment where the backend has Node + `tsx` baked in (the standard runtime image does) but no host access, three pieces run the simulator on a recurring schedule:

- **`server/scripts/run-sim.sh`** — runs _inside_ the backend container. Sane defaults (`SEED` auto-generated from a UTC timestamp, `EVENTS=150`, `DONORS=45` — the pool size, not a guaranteed count of active donors, `REPEAT_DONATION_CHANCE=0.3`, `TRAFFIC=phased`, `RATE=0.06/s` — spreads 150 events across ~42 min so an hourly run covers most of the hour, writes to `/data/sim-runs/<seed>` so output survives container restarts), all overridable via env vars, and prunes runs older than `KEEP_DAYS` (default 14).
- **`scripts/run-simulator.sh`** — host-side wrapper that `docker exec`s into the running backend container to invoke `run-sim.sh`, forwarding any of the env overrides that are set.
- **`scripts/reset-demo.sh`** — host-side nightly reset: `docker compose down -v` (drops the DB volume), brings the stack back up, waits for health, and re-seeds the deterministic baseline. Gated on `DEMO_RESET_ALLOWED=1` so it can never wipe a non-demo stack by accident. Demo data only: it snapshots the operator state (feature-flag toggles, non-demo donor accounts, feedback rows and report files, Service tokens) to `DEMO_RESET_STATE_DIR` before the wipe and restores it after the re-seed (`docs/STAGING_SEED.md` § Preserved state).
- **`scripts/systemd/`** — three systemd units, all `Persistent=true`, installed/enabled by `install-systemd-timers.sh` (`sudo scripts/systemd/install-systemd-timers.sh`; idempotent and safe to re-run after editing unit files):
  - `simulator-run.{service,timer}` — runs the simulator **hourly 06:00–22:00 UTC** for all-day coverage.
  - `demo-reset.{service,timer}` — resets the demo **daily at 04:00 UTC**, after the last sim run of the previous day and before the first of the new one. `demo-reset.service` sets `DEMO_RESET_ALLOWED=1` and pulls `ADMIN_API_KEY` from `EnvironmentFile=` (the project `.env`); note the duplicate-key caveat below.

```bash
# Run once, right now:
./scripts/run-simulator.sh

# With overrides:
EVENTS=300 DONORS=40 RATE=0.1/s ./scripts/run-simulator.sh

# Install the recurring timers (simulator hourly 06-22 UTC + nightly 04:00 UTC reset):
sudo scripts/systemd/install-systemd-timers.sh
journalctl -u simulator-run.service -f   # tail sim logs
journalctl -u demo-reset.service -f      # tail reset logs
```

> **`.env` duplicate-key caveat (applies to `demo-reset.service`).** `reset-demo.sh` re-seeds through the admin API, so the `ADMIN_API_KEY` it uses must match the one the running backend was started with. The project `.env` currently lists `ADMIN_API_KEY` twice (a stale first value and a newer one); docker-compose applies the **last** occurrence, which is what the container sees. `demo-reset.service` reads the whole `.env` via `EnvironmentFile=`, where the **last** `ADMIN_API_KEY` also wins — so seeding and the live backend stay in agreement. If you ever edit the `.env`, keep only one `ADMIN_API_KEY` to avoid drift, or pin it explicitly with an `Environment=ADMIN_API_KEY=...` line in `demo-reset.service`.
>
> If the backend has **no host port mapping** (e.g. the oci-public demo behind Caddy on a shared proxy network), `reset-demo.sh` falls back to health-checking and seeding from a throwaway `curlimages/curl` container on the backend's own Docker network, addressing it by its compose service DNS name (`dono-backend`). It only needs host docker/compose access — which the service's `ubuntu` user has via the `docker` group.
