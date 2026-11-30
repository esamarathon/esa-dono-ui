# Running the Dev Seed on Staging (oci-public)

This guide explains how to run the Prisma seed script on the staging server to create persistent dev accounts and the banner with API keys.

## Overview

The seed script (`server/prisma/seed.ts`) creates:

- ✅ Moderator account at `moderator@localhost`
- ✅ Admin account at `admin@localhost`
- ✅ Broadcast banner displaying current API keys from env vars (opt-in, #92:
  only when the seed runs with `SEED_KEY_BANNER=true` outside production — the
  `docker exec` below passes both; without them the keys are only printed to
  the console)
- ✅ Default feature flags (`feedback`, `auctions`, `donation-acknowledgements`),
  installed with their `SEED_FLAG_*` env initial states (disabled when unset);
  operator toggles survive re-seeding (but not the nightly volume drop — set
  the `SEED_FLAG_*` variables in the host env to keep flags on across resets)

These accounts and the banner persist across database restarts, including staging's daily resets.

## Prerequisites

- SSH access to the oci-public staging server
- Docker running on the staging server
- The staging container must be running (from the latest `dev` branch images)

## Option 1: Remote SSH + Docker Exec (Recommended)

This is the safest approach - run the seed without needing to modify deployment configs.

### Steps:

1. SSH into the staging server:

```bash
ssh oci-public
```

2. Navigate to the deployment directory:

```bash
cd /home/ubuntu/projects/esa-dono-ui
```

3. Run the seed in the running backend container. The runtime image has
   **no npm/npx** (stripped from the image), so invoke `tsx` directly rather
   than going through `prisma db seed` (whose seed runner shells out to `tsx`
   via `$PATH`, which isn't set up in an exec session):

```bash
docker exec -e SEED_KEY_BANNER=true -e NODE_ENV=development -w /app/server esa-dono-ui-dono-backend-1 sh -c '/app/node_modules/.bin/tsx prisma/seed.ts'
```

4. Verify the seed completed successfully - you should see:

```
🌱 Starting seed...
✓ Moderator account: moderator@localhost (ID: ...)
✓ Admin account: admin@localhost (ID: ...)
✓ Banner created/updated with moderator and admin keys
✅ Seed completed successfully!
```

## Option 2: Using the Helper Script

The helper script wraps the same `docker exec` call:

```bash
ssh oci-public
cd /home/ubuntu/projects/esa-dono-ui
./scripts/run-seed-staging.sh esa-dono-ui-dono-backend-1
```

(The script only lives in the repo checkout, not on the deployed server unless
it's been copied there — it's a thin wrapper, so running the `docker exec`
command directly, as in Option 1, works the same.)

## Option 3: Manual Container Access

1. SSH into staging
2. Get a shell in the running container:

```bash
docker exec -it -w /app/server esa-dono-ui-dono-backend-1 sh
```

3. Inside the container, run (the env prefix keeps the API-key banner, #92):

```bash
SEED_KEY_BANNER=true NODE_ENV=development /app/node_modules/.bin/tsx prisma/seed.ts
```

4. Exit the container:

```bash
exit
```

## Verification

After running the seed, verify the accounts were created by:

1. Visiting the staging app at `https://donate.codescales.xyz`
2. Checking the banner API directly:

   ```bash
   curl -s https://donate.codescales.xyz/api/campaign/broadcast
   ```

   Should return the current `key_mod_...` / `key_admin_...` values from staging's `.env`

3. Optionally, test login via moderator key in `/moderate` page

## If the Seed Fails

### Error: "npx: executable file not found in $PATH"

The runtime image strips npm to stay slim — there is no `npx`/`npm` inside it.
Use the binary directly:

```bash
docker exec -e SEED_KEY_BANNER=true -e NODE_ENV=development -w /app/server esa-dono-ui-dono-backend-1 sh -c '/app/node_modules/.bin/tsx prisma/seed.ts'
```

### Error: "spawn tsx ENOENT" (via `prisma db seed`)

`node_modules/.bin` isn't on `$PATH` in an exec session, so Prisma's seed
runner (which shells out to plain `tsx`) can't find it. Skip the Prisma CLI
wrapper and invoke tsx directly, as above.

### Error: "No such file or directory: server/prisma/seed.ts"

Make sure the backend image was built from the latest commit (4d54458 or later with the seed feature). Pull the latest dev image:

```bash
docker compose pull
docker compose up -d
```

Then run the seed again.

### Error: Database locked

Wait a moment and retry - the database might be in use by background tasks.

## Seed Details

**Accounts created:**

- Email: `moderator@localhost` | Role: MODERATOR | email_verified: true
- Email: `admin@localhost` | Role: ADMIN | email_verified: true

**Environment variables read:**

- `MODERATOR_API_KEY` from docker-compose/.env (default: `dev-moderator-key`)
- `ADMIN_API_KEY` from docker-compose/.env (default: `change-me`)

**API Keys shown in banner:**

- Moderator: `key_mod_{MODERATOR_API_KEY}`
- Admin: `key_admin_{ADMIN_API_KEY}`

## Daily Staging Resets

`demo-reset.timer` (04:01 UTC) runs `scripts/reset-demo.sh` through
`demo-reset.service`. It loads the host's `.env` and runs these steps:

1. Drop the database volume (`docker compose down -v`) and start the stack
   again. The backend entrypoint applies every migration.
2. Run `seed-dev.sh` from a helper container on the app network. It creates
   the demo Channels, incentives and donations and, when `SEED_RABBITMQ_URL`
   is set, the RabbitMQ Destination ("MQ Server", exchange `tiltify`, routing
   key `dono-platform.donation`). When `DEMO_SCHEDULE_SLUG` is set, it also
   stores that Crew Corner event slug (and `DEMO_SCHEDULE_STREAM_ID`, when set,
   the stream id) on both demo Channels, so the "Live / Up next" strip
   survives the reset; the event must be published on the configured
   `SCHEDULE_SOURCE_BASE_URL` and have current or future rows or the strip
   still hides.
3. Run `prisma/seed.ts` in the backend container. It creates the dev accounts,
   the key banner, and one active Event with a primary Channel (Stream 1).

To keep the staging RabbitMQ Destination across resets, add this line to the
host's `.env`. The broker is the `staging-rabbitmq` container, reachable as
`rabbitmq` on the app network, with credentials in
`~/projects/staging-mq/.env`:

```bash
SEED_RABBITMQ_URL=amqp://<user>:<password>@rabbitmq:5672
```

Destinations you create by hand in the admin UI are deleted by the nightly reset.

## Integration into Staging Deployment

If you want to make the seed run automatically on staging startup, modify
`docker-entrypoint.backend.sh` to invoke tsx directly (no npx available in
the runtime image):

```bash
# After migrations (add SEED_KEY_BANNER=true + a non-production NODE_ENV for
# the API-key banner — #92; without them the keys are console-only)
(cd server && /app/node_modules/.bin/tsx prisma/seed.ts) || true
```

Then rebuild the backend image. This way the seed runs every time the
container starts.

---

**Last updated:** 2026-09-10 (verified against a live run on oci-public;
deployment migrated from `ghcr.io/codescales/esa-dono-ui/*` to
`ghcr.io/esamarathon/esa-dono-ui/*` as the canonical registry namespace)
**Feature commit:** 4d54458 (dev seed implementation)
