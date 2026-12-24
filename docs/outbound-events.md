# Outbound Webhook Messages (HTTP & RabbitMQ)

Admins configure **Destinations** at `/admin/destinations`. A Destination receives a **webhook message** when something happens on the platform: a new donation, a moderation change, or an incentive change (create, enable, disable, value change) for rewards, polls and targets. Vocabulary: see [`CONTEXT.md`](../CONTEXT.md).

**Message types:** `donation.created`, `donation.updated`, `donation.moderated`, `donation.hidden`, `donation.unhidden`, `incentive.created`, `incentive.enabled`, `incentive.disabled`, `incentive.value_changed`, plus `ping` from the admin "Test ping" button.

Each Destination picks a transport:

- **HTTP**: a signed POST with `X-Webhook-Signature: t=<ts>,v1=<hmac>` (Stripe-style HMAC-SHA256), `X-Webhook-Event: <message type>` and `X-Webhook-Delivery: <delivery id>`. SSL verification can be turned off for self-signed certificates.
- **RabbitMQ**: published with `amqplib` to the configured exchange and routing key. The broker confirms each publish. Properties are `persistent`, `contentType: application/json`, `messageId: <message id>` and `type: <message type>`, with headers `x-webhook-event` and `x-webhook-delivery`.

## Formats

Each Destination also picks a **payload format**. Design: [ADR-0009](adr/0009-tiltify-compatible-messages.md).

- **Native** (default). The envelope `{ id, type, created_at, data }`, one message type per change, filtered by the Destination's `event_types`, sent with its routing key.
  - `donation.created` carries `donation_id`, `external_id`, `amount_cents` (new money), `status`, nullable `pledge_amount_cents`, `wallet_applied_cents`, `channel_id`, `event_id`, `donor_ref`, `donor_name`, `donor_comment`, `hidden_from_overlay` and `allocations`.
  - **`donation.updated` is opt-in**, through an explicit `event_types` subscription. No existing Destination is changed automatically. It carries the same full current `data` as creation. Replace the stored state by `donation_id`, not by adding allocation deltas. It is queued only when this stable content changes, not because a new message id or timestamp was generated.
  - `allocations` has `reward`, `poll` and `target` arrays, live rows only. Every row carries `id`, `amount_cents` and `source` (`donor`, `auto`, `moderator`; claims are always `donor`). Rewards add `reward_id` and claim `status`; polls add `poll_id`, `poll_option_id` and option `status` (pending write-ins included); targets add `target_id`. No claim answers, email or staff identities are included.
  - A credit-funded reward remains one whole claim even when several donations fund it. Its `amount_cents` is this source donation's effective share, not the whole price; `entitlement_amount_cents` and `carrier_donation_id` identify the full recorded price and stable oldest-source carrier. The same claim id can therefore appear in several native donation states: count the entitlement once, not once per funding component. Payment-refund reductions change effective funding without multiplying or cancelling other reward entitlements.
  - `donor_name` and `donor_comment` are the donor's public display data. They are null while the donation is hidden from the overlay.
  - `donation.hidden` / `donation.unhidden` are sent when a moderator hides or shows a donation.
  - Unassigned donations publish nothing until an admin assigns them.
  - `incentive.*` messages carry `event_id`, the Event the incentive belongs to (never null), and `channel_id`: its Channel, or null for a shared incentive, which every Channel of that Event shares (ADR-0012).
- **Tiltify-compatible** (`TILTIFY`, RabbitMQ only). Bare Tiltify-v5 objects for kollekt and esa-layouts-v2, with no envelope. The Destination's event types and routing key are ignored. The exchange defaults to `tiltify` and is declared `topic, durable, autoDelete`.

  | Routing key               | Body                                                                                                                                                                                                                                                                       | Sent when                                                                        |
  | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
  | `<channel-slug>.donation` | the donation: `id`, `amount {currency, value, value_cents}`, `donor_name`, `donor_comment`, `created_at`, `completed_at`, `campaign_id` (Channel), `team_event_id` (Event), `legacy_id: 0`, `sustained: false`, `fundraising_event_id: null`, incentive scalars and arrays | introduced or changed public content (including reversals and write-in approval) |
  | `<slug>.fact.updated`     | the `campaigns/{id}` object (ADR-0014), including `id`, `slug`, `name`, `total_amount_raised: {currency, value}`                                                                                                                                                           | counted money changes: once per affected Channel and Event                       |
  - `amount.value` is a string with two decimals.
  - A hidden donation is sent as `donor_name: "Anonymous"`, `donor_comment: null`, **without `completed_at`**. The overlay removes it, and an overlay that never saw it stays silent.
  - **`"Anonymous"` consequence:** a donor without a display name is also sent as `"Anonymous"`. The overlay therefore removes an anonymous donation after **any** republish of it: hide, show again, or an admin requeue. The fix is on the overlay side (esa-layouts-v2#5).
  - Showing a donation again re-adds it to the overlay **and plays the alert**.
  - The `moderated` review toggle and incentive changes are not sent in this format. Consumers read incentives from the REST API.
  - Every reversal, Pool credit spend, moderator assignment/undo and Payment refund calls the centralized publisher. A changed donation is re-published under the **same id**, excluding reversed rows. Identical Tiltify content is suppressed so staff actions do not replay alerts. The transition corrections are the only forced publications.
  - `amount` is donation money, never the sum of incentive allocations. Scalars retain the first selection, lists the full set, and `target_contributions[].amount` is the target allocation. Pooled donor/auto rows are combined per option/target. Source and staff identity are never sent in this format. A $10 donation can back $10 in each of three categories while `amount` remains $10.
  - A multi-source credit-funded reward appears once with quantity 1 under its stable oldest-source carrier donation. Donation `campaign_id`, money and ids stay source-routed even when the incentive belongs to another Channel; do not infer incentive ownership from the donation Channel.
  - A Wallet refund keeps money counted; a chargeback removes the remaining money. Totals are compared by counted amount, not just status: a Payment refund and a failed Payment refund restored as Wallet credit change totals even while status stays `COMPLETED`. Acceptance of `pending`, `requires_action` or `succeeded` lowers counted money immediately, not on final settlement. `REQUESTED` claim locking and creation rejection/restoration change native claim status only; identical Tiltify content and unchanged totals are suppressed. Later `failed`/`canceled` settlement is flagged without automatic accounting repair; only explicit Wallet-credit resolution restores item money. Shipping is never included in money, Wallet or Pool totals.

**Message identity.** A message carries two different ids (ADR-0013):

- `message_id` is the **occurrence id** — one UUID per message, the AMQP `messageId`, shared by every Destination's row and stable across retries. A requeue sends the same `message_id` again.
- `id` on a **state statement** (`donation.created`, `donation.updated`, `incentive.created`) is the **entity id** — the Donation's or incentive's own id — and `created_at` is that entity's creation time, so the same state always produces the same body. Consumers **upsert** on it. A **change notification** (`donation.moderated`, `donation.hidden`, `donation.unhidden`, `incentive.enabled`, `incentive.disabled`, `incentive.value_changed`) carries a fresh id per occurrence, and its effect is already inside the next state statement.

No environment variables are needed. Destinations, secrets and RabbitMQ URLs are set at runtime in the admin UI. One optional variable, `WEBHOOK_AMQP_CONFIRM_TIMEOUT_MS` (default `10000`), changes the publish-confirm timeout.

## Samples

Real payloads from a pooled $15 donation in the Event `ESA Winter 2026` (`eeeeeeee-…`) on its Channel `Stream 1` (`cccccccc-…`), with ids replaced for readability. `docs-samples.test.ts` rebuilds them and fails when a field is added, removed or changes type. Placeholder ids: Channel reward `aaaaaaaa-…`, shared poll `bbbbbbbb-…-001` with option `bbbbbbbb-…-002`, shared target `dddddddd-…`, donation `ffffffff-…`.

### Native

`incentive.created` for a Channel reward:

```json sample=native:incentive.created:REWARD
{
  "id": "00000000-0000-4000-8000-000000000001",
  "type": "incentive.created",
  "created_at": "2026-01-24T18:30:00.000Z",
  "data": {
    "incentive_kind": "REWARD",
    "incentive_id": "aaaaaaaa-0000-4000-8000-000000000001",
    "event_id": "eeeeeeee-0000-4000-8000-000000000001",
    "channel_id": "cccccccc-0000-4000-8000-000000000001",
    "title": "Signed poster",
    "is_active": true,
    "cost_cents": 1000
  }
}
```

`incentive.created` for a shared target. `event_id` names the owning Event; `channel_id` is null because the target belongs to no Channel (ADR-0012). A poll carries `ends_at` instead of `target_cents`.

```json sample=native:incentive.created:TARGET
{
  "id": "00000000-0000-4000-8000-000000000002",
  "type": "incentive.created",
  "created_at": "2026-01-24T18:30:00.000Z",
  "data": {
    "incentive_kind": "TARGET",
    "incentive_id": "dddddddd-0000-4000-8000-000000000001",
    "event_id": "eeeeeeee-0000-4000-8000-000000000001",
    "channel_id": null,
    "title": "Blindfolded run",
    "is_active": true,
    "target_cents": 50000
  }
}
```

`incentive.value_changed`:

```json sample=native:incentive.value_changed
{
  "id": "00000000-0000-4000-8000-000000000003",
  "type": "incentive.value_changed",
  "created_at": "2026-01-24T18:30:00.000Z",
  "data": {
    "incentive_kind": "TARGET",
    "incentive_id": "dddddddd-0000-4000-8000-000000000001",
    "event_id": "eeeeeeee-0000-4000-8000-000000000001",
    "channel_id": null,
    "title": "Blindfolded run",
    "changed_fields": ["target_cents"],
    "old_target_cents": 50000,
    "new_target_cents": 60000
  }
}
```

`incentive.disabled` (`incentive.enabled` has the same `data`):

```json sample=native:incentive.disabled
{
  "id": "00000000-0000-4000-8000-000000000004",
  "type": "incentive.disabled",
  "created_at": "2026-01-24T18:30:00.000Z",
  "data": {
    "incentive_kind": "REWARD",
    "incentive_id": "aaaaaaaa-0000-4000-8000-000000000001",
    "event_id": "eeeeeeee-0000-4000-8000-000000000001",
    "channel_id": "cccccccc-0000-4000-8000-000000000001",
    "title": "Signed poster"
  }
}
```

`donation.created`. `amount_cents` is new money; each allocation row is one category's share, so the categories can add up to more than the money:

```json sample=native:donation.created
{
  "id": "00000000-0000-4000-8000-000000000005",
  "type": "donation.created",
  "created_at": "2026-01-24T18:30:00.000Z",
  "data": {
    "donation_id": "ffffffff-0000-4000-8000-000000000001",
    "external_id": "cs_test_a1b2c3",
    "amount_cents": 1500,
    "status": "COMPLETED",
    "pledge_amount_cents": 1500,
    "wallet_applied_cents": 0,
    "allocations": {
      "reward": [
        {
          "id": "00000000-0000-4000-8000-000000000006",
          "reward_id": "aaaaaaaa-0000-4000-8000-000000000001",
          "amount_cents": 1000,
          "status": "PENDING",
          "source": "donor"
        }
      ],
      "poll": [
        {
          "id": "00000000-0000-4000-8000-000000000007",
          "poll_id": "bbbbbbbb-0000-4000-8000-000000000001",
          "poll_option_id": "bbbbbbbb-0000-4000-8000-000000000002",
          "amount_cents": 600,
          "source": "donor",
          "status": "ACTIVE"
        },
        {
          "id": "00000000-0000-4000-8000-000000000008",
          "poll_id": "bbbbbbbb-0000-4000-8000-000000000001",
          "poll_option_id": "bbbbbbbb-0000-4000-8000-000000000002",
          "amount_cents": 900,
          "source": "auto",
          "status": "ACTIVE"
        }
      ],
      "target": [
        {
          "id": "00000000-0000-4000-8000-000000000009",
          "target_id": "dddddddd-0000-4000-8000-000000000001",
          "amount_cents": 400,
          "source": "donor"
        },
        {
          "id": "00000000-0000-4000-8000-000000000010",
          "target_id": "dddddddd-0000-4000-8000-000000000001",
          "amount_cents": 1100,
          "source": "auto"
        }
      ]
    },
    "channel_id": "cccccccc-0000-4000-8000-000000000001",
    "event_id": "eeeeeeee-0000-4000-8000-000000000001",
    "donor_ref": "00000000-0000-4000-8000-000000000011",
    "donor_name": "Speedy",
    "donor_comment": "Good luck runners!",
    "hidden_from_overlay": false
  }
}
```

`donation.updated` has the same `data` as `donation.created`, with the current state. Here the donation is hidden from the overlay:

```json sample=native:donation.updated
{
  "id": "00000000-0000-4000-8000-000000000012",
  "type": "donation.updated",
  "created_at": "2026-01-24T18:30:00.000Z",
  "data": {
    "donation_id": "ffffffff-0000-4000-8000-000000000001",
    "external_id": "cs_test_a1b2c3",
    "amount_cents": 1500,
    "status": "COMPLETED",
    "pledge_amount_cents": 1500,
    "wallet_applied_cents": 0,
    "allocations": {
      "reward": [
        {
          "id": "00000000-0000-4000-8000-000000000006",
          "reward_id": "aaaaaaaa-0000-4000-8000-000000000001",
          "amount_cents": 1000,
          "status": "PENDING",
          "source": "donor"
        }
      ],
      "poll": [
        {
          "id": "00000000-0000-4000-8000-000000000007",
          "poll_id": "bbbbbbbb-0000-4000-8000-000000000001",
          "poll_option_id": "bbbbbbbb-0000-4000-8000-000000000002",
          "amount_cents": 600,
          "source": "donor",
          "status": "ACTIVE"
        },
        {
          "id": "00000000-0000-4000-8000-000000000008",
          "poll_id": "bbbbbbbb-0000-4000-8000-000000000001",
          "poll_option_id": "bbbbbbbb-0000-4000-8000-000000000002",
          "amount_cents": 900,
          "source": "auto",
          "status": "ACTIVE"
        }
      ],
      "target": [
        {
          "id": "00000000-0000-4000-8000-000000000009",
          "target_id": "dddddddd-0000-4000-8000-000000000001",
          "amount_cents": 400,
          "source": "donor"
        },
        {
          "id": "00000000-0000-4000-8000-000000000010",
          "target_id": "dddddddd-0000-4000-8000-000000000001",
          "amount_cents": 1100,
          "source": "auto"
        }
      ]
    },
    "channel_id": "cccccccc-0000-4000-8000-000000000001",
    "event_id": "eeeeeeee-0000-4000-8000-000000000001",
    "donor_ref": "00000000-0000-4000-8000-000000000011",
    "donor_name": null,
    "donor_comment": null,
    "hidden_from_overlay": true
  }
}
```

`donation.moderated`:

```json sample=native:donation.moderated
{
  "id": "00000000-0000-4000-8000-000000000013",
  "type": "donation.moderated",
  "created_at": "2026-01-24T18:30:00.000Z",
  "data": {
    "donation_id": "ffffffff-0000-4000-8000-000000000001",
    "external_id": "cs_test_a1b2c3",
    "donor_ref": "00000000-0000-4000-8000-000000000011",
    "moderated": true,
    "moderated_at": "2026-01-24T18:30:00.000Z"
  }
}
```

`donation.hidden` (`donation.unhidden` sends `donor_name` and `donor_comment` again):

```json sample=native:donation.hidden
{
  "id": "00000000-0000-4000-8000-000000000014",
  "type": "donation.hidden",
  "created_at": "2026-01-24T18:30:00.000Z",
  "data": {
    "donation_id": "ffffffff-0000-4000-8000-000000000001",
    "external_id": "cs_test_a1b2c3",
    "channel_id": "cccccccc-0000-4000-8000-000000000001",
    "event_id": "eeeeeeee-0000-4000-8000-000000000001",
    "donor_ref": "00000000-0000-4000-8000-000000000011",
    "donor_name": null,
    "donor_comment": null
  }
}
```

### Tiltify-compatible

`<channel-slug>.donation`. `target_contributions[].amount` is the target's allocation, here donor and auto rows combined:

```json sample=tiltify:donation
{
  "id": "ffffffff-0000-4000-8000-000000000001",
  "legacy_id": 0,
  "amount": {
    "currency": "USD",
    "value": "15.00",
    "value_cents": 1500
  },
  "donor_name": "Speedy",
  "donor_comment": "Good luck runners!",
  "created_at": "2026-01-24T18:30:00.000Z",
  "completed_at": "2026-01-24T18:30:00.000Z",
  "campaign_id": "cccccccc-0000-4000-8000-000000000001",
  "team_event_id": "eeeeeeee-0000-4000-8000-000000000001",
  "fundraising_event_id": null,
  "sustained": false,
  "reward_id": "aaaaaaaa-0000-4000-8000-000000000001",
  "reward_claims": [
    {
      "id": "00000000-0000-4000-8000-000000000006",
      "reward_id": "aaaaaaaa-0000-4000-8000-000000000001",
      "quantity": 1,
      "custom_question": null
    }
  ],
  "poll_id": "bbbbbbbb-0000-4000-8000-000000000001",
  "poll_option_id": "bbbbbbbb-0000-4000-8000-000000000002",
  "poll_votes": [
    {
      "poll_id": "bbbbbbbb-0000-4000-8000-000000000001",
      "poll_option_id": "bbbbbbbb-0000-4000-8000-000000000002"
    }
  ],
  "target_id": "dddddddd-0000-4000-8000-000000000001",
  "target_contributions": [
    {
      "target_id": "dddddddd-0000-4000-8000-000000000001",
      "amount": {
        "currency": "USD",
        "value": "15.00"
      }
    }
  ]
}
```

`<slug>.fact.updated`, sent once for the Channel and once for the Event. The body is the `campaigns/{id}` object, as the bridge sent it (ADR-0014). The Channel's is shown; the Event's has `currency_code`, `supporting_amount_raised` set to its total, empty `parent_facts`, and no `campaign_id`, `supporting_type` or `team_campaign_id`:

```json sample=tiltify:fact.updated
{
  "amount_raised": { "currency": "USD", "value": "15.00" },
  "avatar": { "alt": null, "src": null, "height": 0, "width": 0 },
  "currency_code": null,
  "description": null,
  "donate_url": "https://donate.example.org/donate/esa-winter/esa-winter-stream1",
  "goal": { "currency": "USD", "value": "1000" },
  "has_schedule": true,
  "id": "cccccccc-0000-4000-8000-000000000001",
  "inserted_at": "2026-01-01T12:00:00.000Z",
  "legacy_id": 0,
  "name": "Stream 1",
  "original_goal": { "currency": "USD", "value": "1000" },
  "published_at": "2026-01-01T12:00:00.000Z",
  "retired_at": null,
  "slug": "esa-winter-stream1",
  "status": "published",
  "supportable": null,
  "supporting_amount_raised": null,
  "team": null,
  "team_id": null,
  "user": null,
  "user_id": null,
  "total_amount_raised": { "currency": "USD", "value": "15.00" },
  "updated_at": "2026-01-24T18:30:00.000Z",
  "url": "https://donate.example.org/donate/esa-winter/esa-winter-stream1",
  "cause_id": null,
  "fundraising_event_id": null,
  "parent_facts": [
    {
      "id": "eeeeeeee-0000-4000-8000-000000000001",
      "name": "ESA Winter",
      "usage_type": "team_event"
    }
  ],
  "livestream": null,
  "directed_funds": null,
  "campaign_id": null,
  "supporting_type": "none",
  "team_campaign_id": "eeeeeeee-0000-4000-8000-000000000001"
}
```

## Consumer setup

kollekt and esa-layouts-v2 need two things from us: the **Tiltify-compatible messages** (a `TILTIFY` Destination, § Formats) and the **Tiltify-compatible REST API** at `<APP_BASE_URL>/api/tiltify/` ([ADR-0010](adr/0010-tiltify-compatible-rest-api.md)).

- **REST API.** It serves bare Tiltify-v5 objects and needs no key. The global per-IP API limit applies (`RATE_LIMIT_API`, default 600/min). kollekt polls about 36 times/min per Channel, so with many Channels it exceeds the limit. When kollekt and the overlay call the backend directly on the private Docker network (`http://dono-backend:3001/api/tiltify/`), list their addresses in `RATE_LIMIT_EXEMPT_IPS` (`docs/deployment.md` § Client IP and `TRUST_PROXY`).
- **Totals match.** `total_amount_raised` on `campaigns/{id}` is the same money total as the `fact.updated` message. Incentive totals are allocated amounts, not money totals; their sum may exceed money. Never reconcile incentive sums against donation money.
- **Shared incentives** (no Channel) belong to one Event (ADR-0012). They are listed under every Channel of that Event and under the Event (team campaign), as Tiltify lists a team incentive shared with its streams (ADR-0014). A consumer that reads both lists must keep each id once. Both copies are the same row, so never add their amounts.
- **Targets** are served in `targets`, not in `milestones`. Tiltify can no longer create targets, so this is an ESA extension of the Tiltify shape (ADR-0014 Decision 8).
- **Milestones** (#499, ADR-0014 Decision 9) are served in `milestones`. An Event (team campaign) lists its own milestones; a Channel lists only its own. An Event's milestones are not repeated under its Channels, as on Tiltify. Inactive ones are listed with `active: false`. Reached is not a field: compare `amount` with the campaign's `total_amount_raised`. No message is sent for a milestone, in either format. Kollekt learns only Channels from donations (ADR-0010), so it sees an Event's milestones only if its admin adds the Event's id as a campaign.
- **Always empty:** matches are `[]`.
- **Pending in esa-layouts-v2:** its Tiltify source does not yet keep each poll id once or read `targets` from the team and stream lists, so it shows a shared poll twice and no targets (esa-layouts-v2#20).
- **Pending in Kollekt:** it looks up existing rewards and polls only within the campaign it syncs, so a shared reward or poll listed by a second Channel fails its sync on the duplicate id. Until its fix lands (kollekt#53), an Event with two or more Channels must not have shared rewards or polls (ADR-0014).
- **Field coverage:** every route and message carries the fields the bridge returns, with Tiltify's names and types (ADR-0014). A field we have no data for carries Tiltify's "none" value: `null`, `0`, `false` or an empty image. A Channel's `team_id` is `null`; its Event is in `team_campaign_id`. The `tracker` exchange messages are not provided.

A Tiltify **campaign** is our **Channel** and the **team campaign** is our **Event**. Find their uuids and slugs at `/admin/events`. `GET /api/events` also shows them, but only for active Events and Channels.

| Consumer       | Setting                                    | Value                                                                                                    |
| -------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| kollekt        | `Rabbit.Url`                               | the broker of the `TILTIFY` Destination                                                                  |
| kollekt        | `TiltifyBridge.Url`                        | `<APP_BASE_URL>/api/tiltify/`: **keep the trailing slash** (.NET drops the last path segment without it) |
| esa-layouts-v2 | `rabbitmq.*`                               | the same broker                                                                                          |
| esa-layouts-v2 | `tiltify.api.url`                          | `<APP_BASE_URL>/api/tiltify`                                                                             |
| esa-layouts-v2 | `tiltify.teamCampaign.{slug,id}`           | the Event's slug and uuid                                                                                |
| esa-layouts-v2 | `tiltify.campaigns[].{slug,id,thisStream}` | each Channel's slug and uuid; `thisStream: true` on the one this layout instance shows                   |

**Coordinated consumer dependency:** pooled credit can attach another Channel's incentive to a source-routed donation. Cold or stale Kollekt caches therefore require the focused Kollekt [PR44](https://github.com/esamarathon/kollekt/pull/44) lookup/ingestion fix, in addition to global shared-id handling (kollekt#36). The authorized fix uses the optional same-Event/shared owner lookup in `docs/api-consumers.md`; ordinary Channel lists and poll detail remain own/shared, Event lists contain only the Event's shared incentives, and overlays do not gain other streams' incentives. The bare Tiltify payload is unchanged, but an unqualified "no consumer change" claim is false for this case. Verify cold and warm hydration, allocation values and repeat-update claim preservation using pinned producer/consumer revisions before release. Unit/wire tests or prewarmed caches are not combined runtime acceptance.

## Delivery guarantees

- **Transactional outbox.** A message is queued in the same database transaction as the change that caused it. If the change rolls back, no message is sent. If it commits, the message cannot be lost.
- **Sent immediately.** A commit wakes the dispatcher for the Destinations that received the message. A 5 s timer is only a safety net.
- **FIFO per Destination.** Messages go out in `seq` order. If the oldest waiting message cannot be sent, the Destination **stops and waits**. A later message never overtakes an earlier one. Each Destination has its own queue, so a failing Destination never delays another.
- **At-least-once.** A consumer can receive the same message more than once, for example after a retry or a requeue. Deduplicate on `message_id`: the AMQP `messageId`. On a **state statement**, upsert on `id` — the entity id — which also makes a forced re-publication harmless. The `X-Webhook-Delivery` / `x-webhook-delivery` value identifies one Destination's copy of the message.
- **RabbitMQ "success" means the broker accepted the message**, not that a consumer processed it.
- **PII-safe payloads.** Serializers use an explicit allowlist. Donor email is never sent.

Design and rationale: [ADR-0007](adr/0007-webhook-delivery-semantics.md). It supersedes the delivery sections of [ADR-0005](adr/0005-outbound-webhooks.md).

## Runbook

### Two kinds of failure

| Kind         | What it is                                                                                                                                                                                                        | What the queue does                                                                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Endpoint** | Anything the endpoint or transport reports, or no answer: connection refused, DNS, TLS, timeout, any non-2xx HTTP status (**including 4xx such as 429**), AMQP errors or confirm timeout, missing RabbitMQ config | The message stays `PENDING` and is retried **forever**: after 5 s, 15 s, 60 s, 180 s, then every 180 s. The Destination waits. New messages keep queueing behind it. |
| **Message**  | A problem found without contacting the endpoint: the stored payload is empty or is not valid JSON. This happens only because of a bug.                                                                            | The message becomes `FAILED` and the queue moves on. Requeue it after the bug is fixed.                                                                              |

An outage never turns messages into `FAILED`. It shows up as messages that keep waiting, so **alerting is how you find out** (see below).

### A Destination is stalled

**Symptoms:**

- The `WebhookQueueStalled` alert fires.
- In `/admin/destinations` → delivery log, the oldest `PENDING` row has a rising attempt count and a `last_status_code` or `last_error`.

**Steps:**

1. Read the head row's `last_status_code` / `last_error`:
   - `0` with a network error: the endpoint or broker is unreachable.
   - `401`/`403`: the credentials are wrong.
   - `404`: the URL is wrong.
   - `429`: the endpoint is rate-limiting you.
   - `RabbitMQ destination missing …`: the configuration is incomplete.
2. Fix the endpoint or the Destination's configuration. You need to do nothing else: the next retry sends the head, and the backlog follows in order.
3. To pause delivery while you fix something, set the Destination **inactive**. The stall alert ignores paused Destinations. Its waiting messages are kept and delivery resumes when you set it active again. While it is inactive, new messages are **not** queued for it.

### A message FAILED

**Symptom:** the `WebhookMessageFailed` alert fires. A row is `FAILED` with a `last_error`, for example `payload is empty (never built)` or `payload build failed: …`.

**Steps:**

1. It is a bug. Report it with the `last_error` text.
2. After the fix is deployed, requeue it. Use the **Requeue** button on the row, or **Requeue all failed** on the Destination. Through the API:
   - `POST /api/admin/destinations/:id/deliveries/:deliveryId/requeue`
   - `POST /api/admin/destinations/:id/requeue-failed`

   A requeued message keeps its original `seq`. It is sent next, so it arrives **after** later messages that already succeeded. Consumers deduplicate and upsert by id, so this is safe.

3. You cannot requeue a row whose payload was never built (HTTP 409). Nothing exists to resend.

### Recovery after an outage

When the endpoint comes back, the whole backlog is sent **in order**, as fast as the endpoint accepts it. Expect a burst of messages. Overlays such as esa-layouts-v2 play an alert for each backlogged donation. There is no purge: one Destination can feed several consumers, and a purge would lose donations for all of them.

### Retention

A sweep every 60 s deletes:

- `SUCCESS` rows older than **2 hours**;
- `FAILED` rows older than **24 hours**.

**`PENDING` rows are never deleted.**

A message that was delivered and then lost by the consumer **cannot be resent after its row is deleted**. Neither can a `FAILED` row older than 24 h. The donations themselves remain in the database, and the **Donation feed** below reads them without any retention limit.

### Catch-up: the Donation feed

`GET /api/feed/donations` is the read surface for **catch-up** (#118): what a consumer calls after missing webhook messages. Each **feed item** is the current state of one Donation, shaped exactly like the queued message for that same state and carrying the same `id`, so the consumer's dedup/upsert rule is unchanged. It is generated on read — it is not a message, has no **Delivery**, and is never sent.

```
GET /api/feed/donations?since=2026-01-01T00:00:00Z&limit=100&format=native
Authorization: Bearer key_feed_<FEED_API_KEY>
```

- **Credential.** Its own read-only credential: `key_feed_<FEED_API_KEY>`, or a **Service token** carrying `feed:read` (ADR-0016, sent as `svc_<id>_<secret>`). Unset key and no live token with the scope means the feed is disabled (404). Never the admin key.
- **`format`** defaults to `native`. `tiltify` is legacy, kept while kollekt and esa-layouts-v2 speak Tiltify.
- **`since`** is required on a first call and filters the Donation's **creation** time. A state change inside the window always shows, because every item carries current state. To repair, re-read from a point before the suspected loss; a full re-read from the start of the Event rebuilds everything, refunds and hidden donations included.
- **`cursor`** continues a scan (opaque; `next_cursor` is always returned) and wins over `since`. `has_more` says another page is already waiting.
- Unassigned donations are skipped, as the queue skips them. Donor email is never included.
- Totals need no feed: a totals message follows every donation, the number is on the Tiltify-compatible REST API, and a consumer can recompute it from the items themselves. Incentives are read from the REST API.

### Metrics and alerts

These gauges are on `/api/metrics`. They come from the database and refresh every `METRICS_REFRESH_MS` (default 45 s). Each is labelled `destination_id`, `destination_type` and `payload_format` (`NATIVE` or `TILTIFY`) — the format separates Destinations that share a transport, e.g. two `RABBITMQ` Destinations.

| Metric                                                    | Meaning                                                                                                |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `dono_webhook_queue_depth`                                | `PENDING` messages                                                                                     |
| `dono_webhook_queue_oldest_pending_age_seconds`           | Age of the oldest `PENDING` message (0 if none)                                                        |
| `dono_webhook_queue_failed`                               | `FAILED` messages still retained                                                                       |
| `dono_webhook_destination_active`                         | `1` if the Destination is active, `0` if paused. The stall alert uses it to ignore paused Destinations |
| `dono_webhook_destination_last_success_timestamp_seconds` | Unix time of the last successful delivery that is still retained                                       |

Reference alert rules. They are deployed from `esamarathon/esa-observability`. This copy is for reference only:

```yaml
- alert: WebhookQueueStalled
  expr: >
    dono_webhook_queue_depth > 0
    and dono_webhook_queue_oldest_pending_age_seconds > 300
    and on (destination_id) dono_webhook_destination_active == 1
  for: 1m
- alert: WebhookMessageFailed
  expr: dono_webhook_queue_failed > 0
```

The `and on (destination_id)` join in `WebhookQueueStalled` ignores the other labels, so
adding or changing a Destination label does not break it.

A 5-minute threshold is well above normal latency. A healthy queue drains in under a second, and even a message that has been retried at the 180 s ceiling stays under 5 minutes. There is no rule on last-success age alone, because an idle Destination would fire it.
