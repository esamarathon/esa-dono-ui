# ADR-0013: Webhook Message Identity — Entity Id on State Statements

**Date:** 2026-12-12

**Status:** Accepted

**Related:** PRD-0002 §N, §Q9, esamarathon/esa-dono-ui#118, [ADR-0006](0006-webhook-vocabulary.md) (vocabulary), [ADR-0007](0007-webhook-delivery-semantics.md) (delivery semantics, `message_id`), [ADR-0009](0009-tiltify-compatible-messages.md) (Tiltify messages), [ADR-0011](0011-pooled-allocation-accounting.md) (re-publication). Vocabulary: `CONTEXT.md` (**State statement**, **Change notification**, **Feed item**).

## Context

A webhook message carries two different kinds of identity, and the two payload formats resolved them oppositely:

- **Occurrence identity** — which time this notification happened. `WebhookDelivery.message_id` is this: one id per message, shared by every Destination's row, stable across retries, sent as the AMQP `messageId` (PRD-0002 §Q9).
- **Entity identity** — which **Donation** or incentive a message is about.

TILTIFY put the entity id in `payload.id` (`donation.id`), so consumers upsert on it and re-publication of the same state is idempotent. NATIVE put the occurrence id there, and `emitWebhookMessage` fused the two by copying `payload.id` into `message_id`, so NATIVE could express occurrence identity only. Three consequences:

- A consumer had no upsert key in the envelope. The entity id lived at `data.donation_id`, which no document named as the key.
- A **feed item** — a **state statement** generated on read — could not restate the identity of the message it replaces, because the queued id was random per build. `donation.created`/`donation.updated` also stamped `created_at` at build time, so the same state produced a different body each time.
- Forced re-publication (`forceForTransition`, PRD-0003 §T5) re-emits identical state under a fresh id. Under the documented rule "deduplicate on the message id" that duplicate is not deduplicated, so an accumulating consumer double-counts.

## Decision

**A state statement is identified by the entity it describes; a change notification is identified by its occurrence.**

- A **state statement** (`donation.created`, `donation.updated`, `incentive.created`, and every **feed item**) carries `id` = the entity's id and `created_at` = the entity's creation time. The same state always produces the same body. Consumers **upsert** on `id`.
- A **change notification** (`donation.moderated`, `donation.hidden`, `donation.unhidden`, `incentive.enabled`, `incentive.disabled`, `incentive.value_changed`) carries a fresh occurrence id and its own build time. Its effect is already inside the next state statement.
- `WebhookDelivery.message_id` is the occurrence id and is never the entity id. The Delivery row and `X-Webhook-Delivery` identify a Destination's copy.

## Considered Options

- **Occurrence identity in the envelope (NATIVE as shipped).** Rejected: it gives a consumer no upsert key, it cannot be restated by a read of current state, and forced re-publication is not idempotent under the documented dedup rule.
- **Content-derived id** (hash of `donation_id` + canonical state). Rejected: hide, unhide, hide again returns to an earlier state and yields the first message's id, so a deduplicating consumer drops it and shows the donor's name again.
- **Monotonic version in the id** (`UUIDv5(donation_id, version)`). Rejected: it needs a new column on `Donation` and a backfill to serve a distinction the entity id already covers.

## Consequences

- A **feed item** is byte-identical to the queued **state statement** for the same state, so one serializer and one identity serve both the queue and the feed.
- `emitWebhookMessage` no longer copies `payload.id` into `message_id`; NATIVE matches the separation TILTIFY already had.
- The Tiltify-compatible formats are legacy and being deprecated; their `payload.id` rule is unchanged, so no Tiltify consumer is affected.
