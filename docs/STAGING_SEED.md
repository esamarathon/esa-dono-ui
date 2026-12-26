# Staging and Demo Seed

How to run the Prisma seed (`server/prisma/seed.ts`) on the staging/demo server
(oci-public) and what the daily demo reset re-seeds. For local seeding see
`docs/local-development.md` § Dev Seed; for the one-shot seed command on the
production image see `docs/deployment.md` § Seeding data.

## What the seed creates

- `moderator@localhost` (role `MODERATOR`, `email_verified: true`)
- `admin@localhost` (role `ADMIN`, `email_verified: true`)
- The API-key broadcast banner, on opt-in only (#92): the seed writes it only
  when `SEED_KEY_BANNER=true` **and** it runs outside production (`NODE_ENV`).
  In every other case the keys are printed to the console only (masked when
  stdout is not a terminal). The opt-in is a security guard: the banner is a
  public broadcast (`GET /api/banner` needs no auth), so the raw keys must never
  land in it by accident. The staging/demo seed runs below pass both values
  explicitly — the demo site exists to hand these keys to testers — but the flag
  is off by default everywhere else.
- Default feature flags (`feedback`, `auctions`, `donation-acknowledgements`),
  installed with their `SEED_FLAG_*` env initial states (disabled when unset);
  operator toggles survive re-seeding (but not the nightly volume drop — set the
  `SEED_FLAG_*` variables in the host env to keep flags on across resets)
- One active Event with a primary Channel. It reuses the existing Event and its
  earliest active Channel (after `seed-dev.sh` that is Stream 1,
  `main-marathon`); on a bare database it creates "Main Channel".

The banner shows the **raw** keys, one per line — the `/moderate` and `/admin`
login forms add the `key_mod_`/`key_admin_` prefix themselves. The keys come
from `MODERATOR_API_KEY` and `ADMIN_API_KEY` in the container's `.env` (seed
defaults: raw `dev-moderator-key` and `dev-admin-key`).

The seed is idempotent. The accounts and the banner survive container restarts,
container recreation and the staging daily reset cycle — as long as the
`dono-data` volume itself isn't wiped; re-run the seed if it is.

## Prerequisites

- SSH access to the oci-public staging server (host alias `oci-public`)
- Docker Compose deployed and running on staging
- Images pulled from `ghcr.io/esamarathon/esa-dono-ui` (the canonical org — do
  **not** use `ghcr.io/codescales/esa-dono-ui`)

## Run the seed

### Direct `docker exec` (recommended)

This is the safest approach — no deployment config changes needed:

```bash
# SSH into staging
ssh oci-public

# Deployment directory
cd /home/ubuntu/projects/esa-dono-ui

# Pull latest images and recreate containers (when updating)
docker compose pull
docker compose up -d

# Run the seed — the runtime image has no npm/npx (stripped to save space),
# so invoke tsx directly against the seed script from server/'s working dir,
# where server/package.json's "prisma.seed" config and relative imports resolve.
docker exec -e SEED_KEY_BANNER=true -e NODE_ENV=development -w /app/server esa-dono-ui-dono-backend-1 sh -c '/app/node_modules/.bin/tsx prisma/seed.ts'
```

The two `-e` values carry the banner opt-in (#92): the container runs
`NODE_ENV=production`, and the seed writes the API-key banner only when
`SEED_KEY_BANNER=true` and the seed process is not production. A plain seed run
writes no keys into the public banner.

### Helper script

`scripts/run-seed-staging.sh` is a thin wrapper around the same `docker exec`
(it lives in the repo checkout, so running the command above directly works the
same):

```bash
ssh oci-public
cd /home/ubuntu/projects/esa-dono-ui
./scripts/run-seed-staging.sh esa-dono-ui-dono-backend-1
```

### Interactive container shell

```bash
docker exec -it -w /app/server esa-dono-ui-dono-backend-1 sh
```

Inside the container (the env prefix keeps the API-key banner, #92):

```bash
SEED_KEY_BANNER=true NODE_ENV=development /app/node_modules/.bin/tsx prisma/seed.ts
exit
```

### Expected output

```
🌱 Starting seed...
✓ Moderator account: moderator@localhost (ID: ...)
✓ Admin account: admin@localhost (ID: ...)
✓ Banner created/updated with moderator and admin keys
✓ Default feature flags installed (SEED_FLAG_* initial states; toggles preserved on re-seed)
✓ Event "Default Event" (default-event) is active; primary channel "Stream 1" (main-marathon)
✅ Seed completed successfully!
```

Without the opt-in, the banner line is
`⏭ API-key banner skipped: needs SEED_KEY_BANNER=true and a non-production NODE_ENV (keys are only printed below).`

## Verification

1. Visit the staging app: **https://donate.codescales.xyz**
2. Check the banner directly: `curl -s https://donate.codescales.xyz/api/banner`
3. Test moderator login at `/moderate` with the moderator key from the banner
   (raw value — the login form adds `key_mod_` itself)
4. Test admin login at `/admin` with the admin key from the banner (raw value —
   the login form adds `key_admin_` itself)

## Daily demo reset

`demo-reset.timer` (04:01 UTC) runs `scripts/reset-demo.sh` through
`demo-reset.service`. It loads the host's `.env` and runs these steps:

1. Preserve the operator state (see below) to `DEMO_RESET_STATE_DIR`. If the
   snapshot cannot be taken, the script refuses to reset — nothing is deleted
   yet, and a reset without a snapshot would lose that state for good.
2. Drop the database volume (`docker compose down -v`) and start the stack
   again. The backend entrypoint applies every migration.
3. Run `seed-dev.sh` (directly on the host, or from a helper container on the
   app network when the backend publishes no host port). It creates the demo
   Channels, incentives, donations, sample blocked words and, when
   `SEED_RABBITMQ_URL` is set, the RabbitMQ Destination ("MQ Server", exchange
   `tiltify`, routing key `dono-platform.donation`). When `DEMO_SCHEDULE_SLUG`
   is set, it also stores that Crew Corner event slug (and
   `DEMO_SCHEDULE_STREAM_ID`, when set, the stream id) on both demo Channels, so
   the "Live / Up next" strip survives the reset; the event must be published on
   the configured `SCHEDULE_SOURCE_BASE_URL` and have current or future rows or
   the strip still hides.
4. Run `prisma/seed.ts` in the backend container (same opt-in as above). It
   creates the dev accounts, the key banner, the default feature flags and one
   active Event with a primary Channel (Stream 1).
5. Re-enable the `feedback` feature flag (the demo baseline default) and
   re-upsert the `feedback-agent@localhost` ADMIN donor from
   `DONO_FEEDBACK_AGENT_TOKEN` (without that variable it warns and skips),
   then restore the preserved operator state (below). The restored flag
   toggles win over the demo default.

### The host's `seed-dev.sh` is a copy

The reset runs the `seed-dev.sh` in the deployment directory
(`/home/ubuntu/projects/esa-dono-ui`), not one from the image. Pulling a new
image does not update it, and the same holds for the other host-side ops files
(`scripts/reset-demo.sh`, `scripts/run-simulator.sh`, the systemd units).
Sync the whole set from the repo with:

```bash
./scripts/deploy-staging.sh            # sync drifted/missing files (backup + checksum-verified replace)
./scripts/deploy-staging.sh --check    # report drift only
```

Each replace keeps the previous copy in
`/home/ubuntu/.cache/pi-backups/esa-dono-ui/`. If a file under
`scripts/systemd/` changed, reinstall the units on the host:

```bash
ssh oci-public 'sudo /home/ubuntu/projects/esa-dono-ui/scripts/systemd/install-systemd-timers.sh'
```

Drift is also surfaced without anyone looking: `demo-reset.service` runs
`scripts/check-staging-drift.sh` before every reset and journals any host copy
that lags the manifest baked into the running image (warn-only, it never
blocks the reset).

The next reset uses the synced copy. It must not need endpoints the deployed
image lacks: a failed `curl` aborts the seed (`set -e`).

Last updated 2026-12-19 from `dev` at `dd6ab8e` (#499: the $5,000 Charity
Milestone is an Event milestone, no longer a target), together with the image pin
to that commit. The copy it replaced dated from `fc70128` (2026-10-18), so
that update also brought the Stream 1/Stream 2 Channel names, the sample
blocked words, the Commemorative Badge reward variants and the optional
`DEMO_SCHEDULE_*` schedule. Previous copy: `seed-dev.sh.bak-20261219T034116Z`.

Newer sample content is not in that copy yet: the W2026-shaped rewards (per-unit
perks plus the two merch items), the language, colour, name-choice and naming
polls (the last with moderated write-ins), the four showcase targets with the
two Default target lists, and the milestone ladder. Copy
`seed-dev.sh` again with the steps above before the next reset, or the reset keeps
seeding the older samples.

### Preserved state (survives every reset)

`down -v` removes demo data by design, but four kinds of state are not demo
data, so the script snapshots them to `DEMO_RESET_STATE_DIR` (default
`~/.local/state/esa-dono-demo-reset`, kept mode 0700 — it holds donor login
tokens) before the wipe and restores them after the re-seed:

- **Feature flags** — the operator's toggles, winning over both the seeded
  default and the reset's demo default of enabling `feedback`.
- **Non-demo users** — donor accounts no seed created (real testers and staff;
  the feedback agent donor is one), with role, verified status, wallet credit
  and login token. Demo fixture donors are re-created fresh by `seed-dev.sh`
  and simulator donors (`sim-*@demo.test`) are dropped: both are demo data. A
  pledge hold (`balance_held_cents`) is released back into the Wallet on
  restore — the pledge it backed is gone with the reset.
- **Feedback** — the queue rows and the screenshot/DOM-snapshot files under
  `FEEDBACK_DIR`, with each report's sender remapped by email (the seed
  re-creates demo donors with fresh ids).
- **Service tokens** — name, Scopes, expiry, revocation and the stored hash, so a
  script or timer keeps working with the token it holds. A token that already
  exists when the restore runs is left as it is.

The restore is transactional and idempotent
(`server/scripts/preserve-demo-state.ts import`). On a warning, re-run the
import by hand before the next reset: the next run's export overwrites the
snapshot from the then-live database.

To keep the staging RabbitMQ Destination across resets, add this line to the
host's `.env`. The broker is the `staging-rabbitmq` container, reachable as
`rabbitmq` on the app network, with credentials in `~/projects/staging-mq/.env`:

```bash
SEED_RABBITMQ_URL=amqp://<user>:<password>@rabbitmq:5672
```

Destinations you create by hand in the admin UI are deleted by the nightly reset.

## Seed on every container start (optional)

To run the seed automatically on staging startup, modify
`docker-entrypoint.backend.sh` to invoke tsx directly (no npx available in the
runtime image):

```bash
# After migrations (add SEED_KEY_BANNER=true + a non-production NODE_ENV for
# the API-key banner — #92; without them the keys are console-only)
(cd server && /app/node_modules/.bin/tsx prisma/seed.ts) || true
```

Then rebuild the backend image. This way the seed runs every time the
container starts.

## Container and image notes

- Container names: `esa-dono-ui-dono-backend-1`, `esa-dono-ui-dono-frontend-1`
- Compose file lives at `/home/ubuntu/projects/esa-dono-ui/docker-compose.yml`
- Images: `ghcr.io/esamarathon/esa-dono-ui/backend:dev`,
  `ghcr.io/esamarathon/esa-dono-ui/frontend:dev` (`esamarathon` is the canonical
  registry namespace; the previously-deployed `ghcr.io/codescales/esa-dono-ui/*`
  images are obsolete)
- The runtime image has **no npm/npx** — use `/app/node_modules/.bin/tsx` or
  `/app/node_modules/.bin/prisma` directly

## Troubleshooting

### "npx: executable file not found in $PATH"

The runtime image strips npm to keep it slim. Use the binary directly instead:

```bash
docker exec -e SEED_KEY_BANNER=true -e NODE_ENV=development -w /app/server esa-dono-ui-dono-backend-1 sh -c '/app/node_modules/.bin/tsx prisma/seed.ts'
```

### "spawn tsx ENOENT" (when using `prisma db seed`)

`node_modules/.bin` isn't on `$PATH` in the exec session, so Prisma's seed
runner (which just shells out to `tsx prisma/seed.ts`) can't find `tsx`. Skip
the Prisma CLI wrapper and invoke tsx directly as shown above.

### "No such file or directory: server/prisma/seed.ts"

The running container predates the seed feature. Pull the latest `:dev` image
and recreate:

```bash
docker compose pull
docker compose up -d
```

### Database locked

Wait a moment and retry — the database might be in use by background tasks.
