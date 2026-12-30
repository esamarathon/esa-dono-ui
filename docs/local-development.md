# Local Development

## Setup

```bash
# Clone and install
git clone https://github.com/Codescales/esa-dono-ui.git
cd esa-dono-ui
npm install

# Set up environment
cp .env.example .env
# Edit .env: set ADMIN_API_KEY (local scripts default to change-me), then Stripe and other values as needed

# Initialize the database
npm run db:generate --workspace server
npm run db:migrate --workspace server
cd server && npx prisma db seed && cd ..   # dev moderator/admin accounts + banner (see Dev Seed)

# Start (server on :3001, client on :5173)
npm run dev
```

## Running Tests

```bash
npm test                    # all workspace tests
npm run test --workspace server   # server only
npm run test --workspace client   # client only
npm run test --workspace @dono/shared  # pure pledge planner worked examples
npm run test:ci             # CI mode (junit reporter)
```

## Secret scan

Never commit a secret. `npm install` sets up hooks that run `scripts/secret-scan.sh` on every
commit and push; the first run downloads a pinned gitleaks. If the scan finds something or
cannot run, the commit or push stops. Do not skip it with `--no-verify`: CI scans the whole
history, and GitHub push protection rejects known key formats.

If a secret did get into a commit, rotate it first, then remove it from the history.
A false positive gets a narrow entry in `.gitleaks.toml`.

## Dev Seed

`cd server && npx prisma db seed` runs `server/prisma/seed.ts`. It creates:

- **Moderator account** (`moderator@localhost`) with role `MODERATOR`
- **Admin account** (`admin@localhost`) with role `ADMIN`
- **Banner** at the top of the app displaying the moderator and admin API keys
  (opt-in, #92 — see below)
- **Default feature flags** (`feedback`, `auctions`, `donation-acknowledgements`),
  installed with their `SEED_FLAG_<NAME>` initial state (disabled when unset) so
  they show up under `/admin/feature-flags`; re-seeding preserves an operator's
  toggles (see `docs/admin-event-setup.md` § Feature flags)
- One active Event and an active primary Channel. Newly created Default target lists
  are empty; re-seeding does not overwrite an operator's ordered list.

Seed/admin-added donations without a pledge keep legacy Wallet credit. New pooled
pledges must use `pledge_amount_cents`, a stable `draft_id`, the exact client-shown
`@dono/shared` `planPledge` result and an active `channel_id`. Wallet-only pooled
pledges add no money and pooled fulfillment creates no Wallet credit. To choose
fallbacks, update `/api/admin/channels/:id` (or the moderator equivalent) with
`default_targets: [targetId, …]`: own/shared ids only, in order; inactive/completed entries
are preserved. See `docs/simulating-donations.md` for the simulator's real API boundaries.
The amount-first donate UI and backend ship together. The coordinated parent callers are
described in `docs/api-consumers.md`; the cold cross-Channel Kollekt dependency there is
deferred out of 0.3.0. Local tests or seeding do not establish the runtime release gates in
`docs/deployment.md`.

The banner is written only when `SEED_KEY_BANNER=true` and `NODE_ENV` is not
`production` (#92) — `true` in `.env.example` for local work. The opt-in is a
security guard: the banner is a public broadcast (`GET /api/banner` needs no
auth), so a seed run against a real deployment must never put the keys into it.
Without the opt-in the keys are printed to the console only (masked when stdout
is not a terminal).

The banner shows the **raw** keys, one per line — the `/moderate` and `/admin`
login forms add the `key_mod_`/`key_admin_` prefix themselves. For a direct API
call, add the prefix by hand: `Authorization: Bearer key_mod_<key>` /
`key_admin_<key>`. The keys come from `MODERATOR_API_KEY` and `ADMIN_API_KEY`
env vars (seed defaults: raw `dev-moderator-key` and `dev-admin-key`; configure
matching backend keys explicitly).

The seed is idempotent — re-running it updates the existing accounts and banner.
They survive restarts and are preserved on staging through daily resets; the
banner always displays the current API keys from the `.env` file. For staging
and demo seeding see `docs/STAGING_SEED.md`.

To re-run the seed (e.g., after clearing the DB or updating env keys):

```bash
cd server && npx prisma db seed
```
