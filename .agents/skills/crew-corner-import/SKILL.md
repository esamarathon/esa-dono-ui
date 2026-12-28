---
name: crew-corner-import
description: Import a Crew Corner Event and its incentive proposals into esa-dono-ui (the dono database) — the Event, its Crew Corner schedule Channel, and the approved/shortlisted incentives — with the import:crew-corner script. Use when asked to import an event or incentives from Crew Corner, to set up a new dono Event for a Crew Corner event, or to re-sync the imported incentive list after Crew Corner changes.
---

# Crew Corner import

Bring one Crew Corner event into dono: the Event, one Channel wired to its
schedule, and its approved/shortlisted incentive proposals. One script does the
work — `npm run import:crew-corner --workspace server`
(`server/scripts/crew-corner-import.ts`). Paths below are repo-root relative.

## Before the first run

- **Crew Corner token**: a bearer token with the `incentives` scope, minted by
  a `picks`/`submissions` holder on the event's Submissions page
  (`/events/<slug>/submissions`). Ask the user for it, keep it in a mode-0600
  file under `~/.cache/pi-scratch/<session-id>/`, and delete the file after.
- **Database**: `DATABASE_URL` names the target dono database. Confirm which
  one (local dev, staging, production) with the user before `--apply`.
- **Instance**: `--base-url https://crewcorner-dev.codescales.xyz` for the dev
  instance; the default is production (`https://crewcorner.esamarathon.com`).

## The run

Dry-run is the default and prints the whole plan:

    npm run import:crew-corner --workspace server -- \
      --event <crew-corner-slug> --token-file /absolute/token.txt \
      [--stream 3] [--theme winter]

Read the plan. This step is done when every proposal in an imported status
shows CREATE, UPDATE or UNCHANGED, or a SKIP line whose reason you have
resolved (see below). Then re-run with `--apply`; its report must match the
dry-run line for line.

## What the import does

- Mapping: `goal` → FundTarget (target from `suggestedAmount`), `bidwar` /
  `open_bidwar` → Poll (options from the proposal; `open_bidwar` allows
  write-ins), `naming` / `chain` / `other` → Reward (CUSTOM). `suggestedAmount`
  is read as major currency units (500 = 500.00).
- Identity: every imported row is stamped `crew-corner:incentive:<id>`
  (`external_id` on Reward/Poll/FundTarget, the Donation convention). Re-runs
  update only stamped rows, so hand-made incentives stay as they are and the
  import is safe to repeat after any Crew Corner change.
- Scope: `approved` and `shortlisted` proposals import by default. For an Event
  whose proposals are still uncurated, widen the filter explicitly —
  `--statuses approved,shortlisted,proposed` — and know that imported
  incentives are inactive until somebody activates them.
- The Event is matched by slug (`--slug` overrides a clashing or invalid one)
  and the Channel carries the Crew Corner `schedule_slug` and
  `schedule_stream_id`, so the "Live / Up next" strip works; `--stream` picks
  the stream (default: first), `--channel-name` overrides a taken name. A
  missing primary Channel is filled in.
- SKIP lines are the decisions only you can make: a goal/reward without a
  suggested amount, a bidwar without options, an unknown proposal type, a
  proposal whose type changed after it was imported (resolve the existing
  incentive first). Fix
  the proposal in Crew Corner and re-run, or create the incentive by hand in
  dono. Every source proposal gets exactly one plan line — nothing is dropped
  silently.

- Conflicts stop the run before anything is written, in the dry run too: a
  Channel name used on another Event, or incentives already imported into one.
- Webhook messages are only queued. The running server delivers them within
  seconds; with the server stopped they wait until it starts.

## After the import (manual)

Activation is dono-side: imported incentives start INACTIVE, and `is_active`,
`ends_at` and quantities are never synced. Activate the incentives at launch
and set poll end times by hand (`closeAtHint` is not imported), then activate
the Event — all following docs/admin-event-setup.md. The automatic poll pick
(#585) needs an end time: a poll without one is never picked.
