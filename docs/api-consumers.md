# API consumers

Callers of this backend outside this repository, plus the test and staging tooling that is
tracked here. The consumer applications live in sibling folders of this repo, under
`/var/lib/ai-workspace/projects/esa/`; that parent folder is not a git repository. Check this
list before you rename, remove or reshape an endpoint or a response field. Then confirm it,
because the list can be stale:

```bash
# Sibling applications (this repository excluded)
cd /var/lib/ai-workspace/projects/esa && rg -uu -n \
  --glob '!**/node_modules/**' --glob '!**/.git/**' --glob '!**/dist/**' --glob '!**/.venv/**' \
  --glob '!esa-dono-ui*/**' '<endpoint path or field name>'

# Tooling tracked here
rg -n '<endpoint path or field name>' tests staging
```

## Machine credentials (#561)

A machine caller holds a **Service token** with the narrowest **Scopes** below (ADR-0016),
not an operational key. Minimum per known consumer:

- **esa-observability** (`GET /metrics` scrape): `metrics:read`.
- **kollekt and esa-layouts-v2** (Donation feed **catch-up**): `feed:read`. Their other
  reads — the Tiltify-compatible API, the public donate lists — need no credential at all.
- **`staging/*.py` and `scripts/e2e-*.ts`**: `admin:simulate-donation`, `admin:donations`,
  and the incentive/identity scopes a script drives (`admin:events`, `admin:channels`,
  `admin:rewards`, `admin:polls`, `admin:targets`, `admin:auctions`, `admin:pledges` for
  `check-stripe`); `scripts/e2e-incentives.ts` also drives moderator routes, which need the
  matching `moderator:*` scopes. `POST /admin/simulate-donation` never returns the donor's
  `token` to a Service token, so a script that then spends as that donor
  (`scripts/e2e-incentives.ts`, the simulator) still needs `key_admin_`.

The operational keys (`key_admin_`/`key_mod_`/`key_metrics_`/`key_feed_`) stay as
break-glass and bootstrap and grant their class's full permission (ADR-0016 Decision 5).

Paths below are relative to `/api`.

## Message and read-API consumers

- **`GET /admin/donors` and `POST /admin/donors`** no longer return `magic_token` or
  `token_expires_at`, for any credential. `POST /admin/donors/:id/regenerate-token` is the
  way to obtain a donor's token, and is closed to Service tokens.

- **Incentive rows carry `external_id`** (on `Reward`, `Poll` and `FundTarget` in every
  list/detail response): nullable import provenance (e.g. `"crew-corner:incentive:12"`,
  the `Donation.external_id` convention), null for hand-made rows. Purely additive —
  existing consumers are unaffected. Documented in `server/openapi.yaml`.

- **Public stale-link Event resolver (`GET /lookup/:kind/:id`) (#398)**: new public read
  that resolves a reward, poll, target, auction or channel id to its owning Event —
  `{ kind, id, event: { id, name, slug, is_active } }` — including inactive and ended
  Events, so a dead deep link can name the Event it belonged to. Shared incentives resolve
  to their Event (ADR-0012). Unknown kinds and ids return 404. It exposes nothing else:
  no donor data, no staff data, no amounts. No sibling consumer exists yet; the donate
  page's stale-link naming (a later issue) will be its first caller.

- **Public donate lists** (`GET /channels`, `/rewards`, `/polls`, `/targets`, `/auctions`)
  (#395): these lists now return only rows of an **active Event** — rows of an inactive
  Event are absent. Staff (admin/moderator) lists are unchanged and still see every
  Event. The Tiltify-compatible `/tiltify` API builds its own queries and is unchanged.
  Consumers of these lists confirmed with the sibling search above: `staging/reconcile.py`
  and `staging/smoke-test.py` (`GET /channels`), `tests/e2e-harness/scripts/e2e-incentives.ts` (`/polls`,
  `/targets`, `/rewards`), and the planned esamarathon.com integration
  (`esamarathon.com/.scratch/site-migration/issues/04-dono-ui-integration-surface.md`).
  All of them run against active-Event fixtures, so no caller change is required.
- **`POST /admin/simulate-donation` unchannelled donations (#396)**: without `channel_id`
  and `event_id`, the donation routes to the sole active Event's primary Channel only
  when exactly one Event is active; with 0 or 2+ active Events the intake now returns
  400 instead of recording an unassigned donation (Stripe and Wallet intake still record
  paid money unassigned). All known callers pass `channel_id`
  (`staging/smoke-test.py`, `staging/incentive-test.py`, `tests/e2e-harness/scripts/e2e-incentives.ts`,
  `tests/e2e-harness/scripts/e2e-overlay.ts`) and are unaffected. New pledges and direct incentive spends
  against a non-active Event return 409 (pool-credit apply is exempt until Event end).
- **Milestones (#499)**: new public `GET /milestones?event=<id>[&channel=<id>]`, shaped
  like `/targets` (bare array of rows: `id`, `title`, `amount_cents`, `is_active`, `event_id`,
  `channel_id`, timestamps), active milestones of an active Event ordered by amount. No
  consumer calls it yet; the donor-facing display (#500) will be its first caller. The
  Tiltify-compatible `campaign/{id}/milestones` is no longer `[]`: an Event id lists the
  Event's milestones, a Channel id only the Channel's own. esa-layouts-v2
  (`extension/util/tiltify.ts` `getMilestones`, `MilestoneBar.vue`) reads `id`, `name`,
  `active` and `amount.value`, and shows only the team campaign's (the Event's) milestones.
  Kollekt does not read milestones. New admin-only `/admin/milestones` CRUD has no external
  caller.
- **Milestone moderator update (#536)**: new `PUT /moderator/milestones/{id}` with the
  admin route's body semantics (`is_active` in the body, undefined fields unchanged).
  Kollekt's Activate/Deactivate control calls it from its trusted server with the
  moderator key to toggle `is_active` at the source; milestone ids come from the
  Tiltify-compatible `campaign/{id}/milestones`. Create, list and delete stay admin-only.
- **Incentive and milestone PATCH writes (#549)**: new
  `PATCH /moderator/{rewards|polls|targets|milestones}/{id}` (also on `/admin`) that
  changes only the fields in the body. A `{ "is_active": boolean }` body toggles one
  incentive at its source and cannot clear `quantity_total`/`image_url`, reset poll
  settings or replace variant rows — the safe body for Kollekt's Activate/Deactivate
  control (esamarathon/kollekt#54), which does not hold fields like `option_sets`,
  `variants` or `auto_approve` and cannot build a full `PUT` body. Same side effects and
  lifecycle messages as the matching `PUT` change; unknown fields and an empty body are
  400s. `PUT` is unchanged.
- **kollekt** and **esa-layouts-v2**: the Tiltify-compatible messages (a `TILTIFY` Destination) and
  the Tiltify-compatible REST API under `/tiltify`. See `docs/outbound-events.md` § Consumer setup
  and ADR-0010.
- **esa-observability**: scrapes `GET /metrics` (`config/victoriametrics/promscrape.yml`, job
  `dono-backend`). Its README queries `dono_donated_cents_total`. See `docs/webhooks-and-metrics.md`.
- **The Donation feed** (`GET /api/feed/donations`, #118): catch-up reads for webhook
  consumers after lost messages. Read-only, on its own `FEED_API_KEY`
  (`Authorization: Bearer key_feed_<key>`, never the admin key). No consumer calls it yet;
  kollekt and esa-layouts-v2 are the expected first callers. Items are state statements
  byte-identical to the queued body (ADR-0013), so a consumer's upsert rule is unchanged.
- **Total raised in the navbar (#581)**: the public pledge reads (`POST /pledge`,
  `GET /pledge/:token`) gain nullable `event_name` and `event_slug` — the Event the
  donation goes to (additive; null when unassigned or the Channel is gone). Breaking for
  exact-shape readers of `GET /api/feature-flags`: the `event-total` key is gone (the
  total raised is always shown now), and the fixed-shape `required` list in
  `server/openapi.yaml` drops it. `GET /api/campaign` is unchanged.
- **Goal → target rename (#510), breaking**: routes moved to `/targets`,
  `/admin/targets`, `/moderator/targets`, `/pledge/default-target/:channelId` and
  `/lookup/target/:id`; fields and values moved to `default_targets`, `total_targets`,
  `target_id`, `kind: "TARGET"` and `category: "target"`. The old **paths** keep working
  by silent rewrite (`server/middleware/legacyPaths.ts`), so callers that only use the
  old paths are unaffected. The old **wire names** have no alias: a caller that sends
  `kind: "GOAL"` or reads `default_goals`, `total_goals`, `goal_id` or
  `category: "goal"` breaks. The tracked callers (`tests/e2e-harness/scripts/`,
  `staging/incentive-test.py`) use the target names throughout; the planned
  esamarathon.com integration still needs updating;
  `staging/reconcile.py` and `staging/smoke-test.py` call no renamed path, but their
  `GET /channels` responses now carry `default_targets` instead of `default_goals`
  (not verified from this repo whether they read it). The
  Tiltify-compatible `/tiltify` wire is unchanged (`target`, `original_goal`).

Sweep confirmation (2026-12-05, #405): the sibling search above was re-run for every
endpoint and field the donate-flow scoping changed — `lookup/`, `event_totals`, the
public lists (`/channels`, `/rewards`, `/polls`, `/targets`, `/auctions`),
`simulate-donation`, `/admin/stats` and `/moderator/stats`. The scoping entries above
(#395, #396, #398) are accurate and their consumer set is unchanged:
`staging/reconcile.py` and `staging/smoke-test.py` read `GET /channels`,
`tests/e2e-harness/scripts/e2e-incentives.ts` reads `/polls`, `/targets` and `/rewards`,
`tests/e2e-harness/scripts/test-e2e.sh` reads `GET /admin/stats` (status code only), and the planned
esamarathon.com integration
(`esamarathon.com/.scratch/site-migration/issues/04-dono-ui-integration-surface.md`)
lists the same public lists and spend routes. Nothing outside this repo references
`event_totals` or `GET /lookup/:kind/:id` yet. No caller change is required.
The moderator copy of `event_totals` omits `channels` (per-Channel staff stats are
admin-only); its only reader is this repo's moderator dashboard.

## Optional ESA incentive lookup capability (#189)

The Tiltify-compatible API adds only these optional ESA-specific reads (relative to
`/api/tiltify/`, retaining the trailing slash on the consumer's base URL):

- `GET campaign/:id/lookup/rewards/:reward_id`
- `GET campaign/:id/lookup/targets/:target_id`
- `GET campaign/:id/lookup/polls/:poll_id`

A successful response is `{campaign_id: string, incentive: <existing bare DTO>}`.
`campaign_id` is the incentive's **true owner**, not the requested context: the owning
Channel UUID, or for a shared incentive its **Event UUID** (the team campaign;
ADR-0012). It is never null. `:id` must resolve to a known Channel or Event, including
inactive historical identities. The incentive must belong to that same Event, as a
Channel incentive or a shared one. An unknown context/resource, or an incentive of
another Event (shared ones included), returns 404. Lookup reads current amounts, active state, stock
and approved poll options through the same builders as the existing lists/detail.
No donor email, staff information, claim answers or other private data is returned.

A shared target looked up from a Channel of its Event (`GET campaign/<channel id>/lookup/targets/<target id>`) names the Event as its owner. The test `docs-samples.test.ts` keeps this sample in step with the real response:

```json sample=lookup:targets
{
  "campaign_id": "eeeeeeee-0000-4000-8000-000000000001",
  "incentive": {
    "id": "dddddddd-0000-4000-8000-000000000001",
    "legacy_id": 0,
    "name": "Blindfolded run",
    "active": true,
    "amount": {
      "currency": "USD",
      "value": "600"
    },
    "amount_raised": {
      "currency": "USD",
      "value": "15.00"
    },
    "ends_at": null,
    "inserted_at": "2026-01-24T18:30:00.000Z",
    "updated_at": "2026-01-24T18:30:00.000Z"
  }
}
```

This is an optional ESA capability for Kollekt to resolve cold or stale cross-Channel
references after pooled allocations. A legacy source or 404 keeps the consumer's old
behavior; no new configuration, auth or feature flag is required. Keep these envelopes
separate from ordinary Tiltify models. Consumers must handle globally unique shared
incentive ids without duplicate inserts and retain the verified owner when resolving
cross-Channel metadata. Donation source Channel routing, money and ids never change.

Channel lists remain own plus the shared incentives of the Channel's Event. An Event
(team campaign) lists its shared incentives, like Tiltify team-level incentives
(ADR-0012), and `campaign/{eventId}/polls/:poll_id` serves its shared polls. A shared
incentive therefore appears in both lists, and a consumer that reads both must keep each id
once. esa-layouts-v2 does not do this yet, and does not read `targets`: esa-layouts-v2#9
merged without that change, which is pending (esa-layouts-v2#20). Kollekt does not keep each
id once either and fails with two or more Channels (kollekt#53, ADR-0014). Real Tiltify lists a shared
team incentive the same way, so both are consumer fixes.
Kollekt#44 must be deployed after this step. Ordinary Channel `polls/:poll_id` remains
scoped to that Channel's own/shared polls (404 for another Channel's poll). Nothing changes overlay list scope. The focused
[Kollekt PR44](https://github.com/esamarathon/kollekt/pull/44) transport/ingestion fix is a
coordinated dependency for cold/stale cross-Channel hydration, not an optional operator
briefing. It retains verified incentive ownership, consumes supplied per-target allocation
values and preserves processed claim state on donation replacement. The original PRD's
"no consumer change" assumption does not cover this case. Producer/unit/wire tests alone
do not establish combined-consumer release readiness: cold and warm runtime checks must
use pinned source/image revisions without prewarming, list widening or donation rerouting.

## Test and staging tooling (tracked here)

| Caller                                        | How it runs                                                    | Endpoints                                                                                                                                                                                                                                                                                                |
| --------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `staging/reconcile.py`                        | **systemd timer on staging** (`esa-consumers-reconcile.timer`) | `GET /channels`, `GET /admin/events`, `GET`/`POST`/`PUT /admin/destinations`, `/tiltify/…`                                                                                                                                                                                                               |
| `tests/e2e-harness/scripts/e2e-incentives.ts` | `tests/e2e-harness/scripts/test-incentives.sh`                 | `POST /pledge`, `GET /pledge/:token`, public poll/target/reward spend routes, `POST /admin/{polls,targets,rewards,simulate-donation}`, `GET /admin/donations`, `GET /admin/claims`, `GET /moderator/polls/:id/custom-entries`, `PATCH /moderator/polls/custom-entries/:id`, `GET /tiltify/campaigns/:id` |
| `tests/e2e-harness/scripts/e2e-overlay.ts`    | `tests/e2e-harness/scripts/e2e-common.sh`                      | `GET`/`POST`/`PUT /admin/events`, `GET`/`POST`/`PUT /admin/channels`, `/admin/destinations` (incl. `/:id/deliveries`), `POST /admin/simulate-donation`, `GET /tiltify/campaigns/:id`                                                                                                                     |
| `tests/e2e-harness/scripts/test-e2e.sh`       | manual / E2E                                                   | `GET /health`, `GET /admin/stats` (status code only)                                                                                                                                                                                                                                                     |
| `tests/e2e-harness/scripts/start-e2e.sh`      | E2E startup                                                    | `GET /health`                                                                                                                                                                                                                                                                                            |
| `staging/smoke-test.py`                       | manual                                                         | `/admin/destinations`, `POST /admin/simulate-donation`, `GET /channels`, `GET /tiltify/campaigns/:id`                                                                                                                                                                                                    |
| `staging/incentive-test.py`                   | manual                                                         | `POST /admin/simulate-donation`. It also imports `services/pledge.ts` `createPledge` and the shared planner directly, with explicit D/draft/plan and `pledge.new_money_cents`.                                                                                                                           |

## Amount-first pledge contract (#185)

`POST /pledge` now requires `pledge_amount_cents`, a stable `draft_id`, the client-shown
`plan` from `@dono/shared` `planPledge`, `channel_id`, and `items` (possibly empty).
`top_up_cents`, or a missing pledge amount, returns 400:
"The donate page was updated. Reload to continue."

A valid donor session is resolved before planning; email alone cannot fund a pledge.
A new-attempt mismatch returns 409 with `{error, plan, items}` and no pledge or Wallet
hold. Confirm the corrected review before resubmitting. Existing-draft retries return
the original server plan with its held funding before comparison. Each category has
an independent Pool; `Donation.amount_cents` and money totals count **new money only**,
not Wallet funding, incentive amounts or shipping.

New POST/GET responses have `format: POOLED`, `pledge_amount_cents`, `plan`,
`wallet_applied_cents`, `new_money_cents` and `requires_shipping`. They never expose
`total_cents`, `top_up_cents` or `wallet_discount_cents`. GET still supports a read-only
`format: LEGACY` variant with historical totals/items; it is not a new pledge contract.
No donor email or session token is exposed by this read endpoint. Every read shape also
carries `channel_name` next to `channel_id` (null when unassigned or the Channel is gone)
so a read-only review never has to render a raw id. Since #581 every read shape also
carries `event_name` and `event_slug` (null under the same condition) — the Event the
donation goes to, so the receipt can show its own Event.

Stored `plan.selections[]` rows carry `label` — the display name captured at plan time
(reward title with its variant options, or the target/option name). It is display-only
metadata: the exact plan comparison ignores it, so a corrected 409 plan can be
resubmitted unchanged, and plans stored before this field simply omit it.

`POST /pledge` accepts `auto_opt_out` (`{poll, target}` booleans, #516) — the donor's
per-category removal of automatic money — and every `plan` carries `auto_opt_out`. The
field must match the shown plan (the exact comparison covers it); absent means both
false, and plans stored before this field read as both false. `planPledge` adds no
top-ups for an opted-out category. `GET /moderator/unused-pool-money` items carry
`donor_removed: {poll, target}` (information only: the donor removed that category's
automatic money at review).

Every `plan` also carries `auto_poll_pick` (#585): the automatic poll pick
(`{poll_id, option_id, amount_cents, label, poll_title}`) or null. It is not a
selection and never receives top-ups; `label` and `poll_title` are display metadata
that the exact plan comparison ignores. Client and server compute it from the same
shared rule over live votes and the public flags, so a changed pick is a changed plan
(resolved by the corrected 409 review). A stored or corrected `plan` also carries
`comment_stops_target`: whether the comment keeps the automatic target money off,
decided at `createPledge`; the exact plan comparison ignores it. `GET /api/feature-flags` gains the three
public flags `auto-poll-pick`, `auto-poll-pick-with-comment` and
`auto-target-pick-with-comment`.

The repo simulator reads `/donor` and live `/rewards`, sends the shared plan and a stable
run/donor/sequence draft id, and verifies `/pledge/:token` fulfillment. It does not
complete Stripe or release held funding. Tiltify retains its existing shape; pooled
donor/auto rows are combined per option/target and allocations remain distinct from money.

**Coordinated rollout (#194):** the callers are tracked here
(`tests/e2e-harness/scripts/e2e-incentives.ts`, `tests/e2e-harness/scripts/e2e-incentives-browser.ts`,
`staging/incentive-test.py`), so no patch has to be applied beside the checkout. Run them at the
revision of this repository you are testing, as described in `docs/deployment.md` and
`tests/e2e-harness/README.md`.
The public caller confirms a real corrected-409 plan and independently tests D1500:
reward1500, polls500+1000, targets643+857 (money1500, not category sum4500). The direct
staging caller uses the shared planner. Both settle through admin simulated intake,
preserving optional pledge token and external id; neither claims Stripe Checkout or
exact-Session coverage. Physical direct-Wallet claims must reject without side effects.
Direct Wallet claims, votes, write-ins and target contributions send the test Channel as
`channel_id` (ADR-0012).
The matrix requires a dedicated fresh sandbox; the staging probe has no live defaults.

Historical correction replays retain donation ids, statuses, refund links and allocations.
Verified shipping is extracted once from all four known legacy statuses, including PENDING
and CHARGEBACK. It lowers receipt amount and cumulative donor `total_donated`, but changes
counted-money totals only for COMPLETED/REFUNDED. Operator reports distinguish `received_cents`
(all-status current cash receipts, excluding exact `wallet-<uuid>` identifiers) from
`counted_cents`. A positive fee requires the donor total to match that receipt history;
ambiguous totals require manual review, not normalization to counted money. The unshipped
wallet backfill, report selection and publication proof all require the literal `wallet-`
prefix plus an exact 8-4-4-4-12 hexadecimal UUID (either hex case); non-UUID wallet-prefix
cash is not zeroed or treated as Wallet-only. These corrections do not repair old reversals.
See `docs/deployment.md` for binding acknowledgement and non-dispatching publication.

## Checkout reconciliation contract (#186)

All paths are relative to `/api`, with empty POST bodies:

| Endpoint                               | Contract                                                                                                                                                              |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /pledge/:token`                   | Immutable POOLED/LEGACY review and derived payment state; no email/auth token.                                                                                        |
| `POST /pledge/:token/reconcile`        | Public exact-token Stripe reconciliation, never donor authentication.                                                                                                 |
| `POST /pledge/:token/cancel`           | Expire first, retrieve if unclear; release once only after confirmed non-payment. Wallet-bound pledges require their owning donor session. LEGACY is read-only (409). |
| `POST /pledge/:token/continue`         | Reconcile then return the same payable Session, or retry the frozen create/key within 24h. No replanning. Same owner/LEGACY restrictions as cancel.                   |
| `POST /admin/pledges/:id/check-stripe` | Admin key/ADMIN donor session only; the same reconciliation. No manual release.                                                                                       |

Common public fields: `payment_state`, `can_edit`, `can_continue`, `read_only`,
`admin_review_required`, `donate_url` (nullable), and `has_checkout`. POST `/pledge`
also returns nullable `checkout_error`; a failed create retains its confirmed plan/hold.
Action conflicts return 409 with `{error, pledge}` (the safe public projection).

States:

- `READY`: confirmed, with no known payment attempt (also possible with Stripe unconfigured).
- `OPEN`: continue only the same Session. The review stays read-only.
- `PROCESSING`: complete/unpaid; payment can still settle. Keep the hold and block edits/new checkout. An async-failure notification with current processing/retryable PaymentIntent evidence also retains funding; its receipt allows later reconciliation.
- `UNKNOWN`: create/expire/retrieve is unresolved. Keep the hold and block edits/new checkout.
- `NON_PAYMENT`: authoritative non-payment; only a POOLED pledge has `can_edit=true`/`read_only=false`.
- `FULFILLED`: original immutable plan fulfilled once; never undone by a cancel/expired response.
- `LEGACY_PAID`: derived from an old-shape pledge's linked cash-only receipt, with raw `status=EXPIRED`; original historical `FULFILLED` pledges remain fulfilled. New money is Wallet credit without D/allocations. Historical review stays read-only; pledge amount is unavailable. A legacy lost create with no stored Session id atomically binds its first verified paid non-recovered Session for this cash-only receipt, never for original incentive fulfillment.
- `PAYMENT_REVIEW`: contradictory paid-after-release money recorded as NULL-D Wallet credit because all original W could not be reacquired. `admin_review_required=true`. Do not report original incentives fulfilled or delete a draft as a fulfilled pledge.

A late pooled payment fulfills normally while funding stays held, or after atomically
reacquiring all released W. Under the [approved amendment](https://github.com/esamarathon/esa-dono-ui/issues/186#issuecomment-6164165797),
D=1000/W=950/cash=50 with W spent elsewhere records only cash=50 as legacy Wallet credit,
with the original pledge linked, routing/comment/name retained and no allocations/debt.
Shipping stays outside all totals. Both special late outcomes are distinct from `FULFILLED`.

Stripe success returns to `/pledge/:token`; cancel returns to `/pledge/:token?cancelled=1`.
A browser cancel and an elapsed local deadline are not non-payment. Session recovery is
disabled. Lost-create retries reuse exact parameters/key only within 24 hours; later
reconciliation discovers the original Session without issuing another create. Unknown
or ambiguous discovery remains blocked. No operation establishes a donor session.

Stripe adapters/synthetic tests must provide `status='complete'` and `payment_status='paid'`
to record payment; `completed` alone is insufficient. Pooled Stripe intake also requires
the exact persisted Checkout Session id. Supplying an unknown pledge token never falls
back to email; no-token historical matching remains legacy-only. Existing auction
completed/expired handling and Tiltify wire shapes are unchanged. The tracked #194 caller
patch avoids fake Stripe Session injection; it does not weaken this boundary.

Legacy async-failure handoff: `reconcileCheckoutNotification` returns
`{legacy_async_failure: {donation_id, checkout_session_id, pledge_token}}` internally for an existing
NULL-D donation and persists the bound pledge's `payment_status='failed'`. The webhook
consumes it through the common legacy chargeback transaction and publisher before responding
`{received:true}`. Duplicates and terminal historical records do not adjust credit twice.

## Reversals and current-state messages (#188)

`GET /admin/donations/:id/reversal-preview?status=REFUNDED|CHARGEBACK` returns the same
server-computed Wallet/money/row/retained-claim effect used on confirmation. Status PATCH
retains its path and response, with admin-only email added in the router. `REQUESTED`
Payment refunds return 409; terminal and zero-money chargebacks are blocked. Claims permit
only live PENDING/FULFILLED transitions; charged-back/REQUESTED claims return 409.
`POST /admin/claims/:id/acknowledge-chargeback` accepts optional `{note}` and clears a
shipped flag, recording actor/time without changing stock or credit.

Pooled row reversals create category Pool credit (donor/auto) or computed Unused pool money
(moderator), never Wallet credit. Legacy rows retain one-to-one Wallet refunds at recorded
prices. Target completion is recomputed against its target after ordinary reversals; chargebacks
keep completed targets complete. Shared services and moderator responses never include donor email.

Pool credit is combined per category across the donor's source donations in one Event,
with own-Event/all-Channel and shared targets. Draws use oldest donation first. Canonical
`PoolCreditRedemption` rows can fund one whole reward claim from several donations; a null
claim donation id is not proof of legacy Wallet spending. Effective component funding is
original consumption minus audited refund reduction. Native allocations show source-local
shares, while Tiltify carries the whole claim once under its stable oldest-source carrier.
Reversal restores original grants. This does not widen ordinary incentive list scope.

Native `donation.created` adds status, pledge amount, Wallet funding and live `allocations`
with source. New `donation.updated` carries the same full safe data and requires explicit
Destination opt-in. Tiltify keeps money/scalars/lists/target-amount contracts with no source;
changed allocations replace the donation under the same id. See `docs/outbound-events.md`.
