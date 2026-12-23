# ADR-0015: Stripe payment identification and the shipping list

**Date:** 2026-12-22

**Status:** Accepted

**Related:** [ADR-0002](0002-migrate-payments-tiltify-to-stripe.md) (Stripe payments, address collected by Stripe), [ADR-0011](0011-pooled-allocation-accounting.md) (Wallet credit and Pool accounting that make item prices not sum to the charge), `server/services/stripe.ts`, `server/services/paymentDescription.ts`, `server/services/checkout.ts`

## Context

Operators read the Stripe dashboard as the record of what was paid. A pledge arrives there as one line item named "Donation to Event name" with no item text and no reference to our own records.

Facts that shape the decision:

- A **physical reward** must be shipped, and the shipping address is collected by Stripe Checkout and never stored here (ADR-0002). Stripe is the only place a packer can read it.
- The **Donation** row — what staff open at `/admin/donations/<id>` and what a **RewardClaim** hangs off — exists only after `intakeDonation()` records the verified paid notification. The donation id therefore cannot be known when the Checkout Session is created.
- The charged amount is the **Pledge amount** minus **Wallet credit**, and auto-allocation spreads Pool money across items. Item prices never sum to the charge, so per-item money would be wrong on the payment.
- The admin donation detail already shows `external_id` (the Checkout Session id), so a payment is reachable from a donation; nothing reaches the donation from the payment until the payment names it.

## Decision

1. **The payment carries a shipping list, and only that.** The single charged line item's `product_data.description` and the PaymentIntent `description` print every physical reward line as `quantity× title (option=value, …)`, in the donor's review order. Digital, shoutout and custom rewards, poll votes, own entries and targets are omitted: they never ship, and the claim, vote and contribution records carry them. A pledge with nothing to ship gets no description at all.
2. **No money in the description.** Per-line prices cannot sum to the charged amount, and Stripe must never display a false sum. The amount stays on the single line item.
3. **No shorthand for option names or values.** Shorthand is structural only (`2×`, `key=value`, `;` between lines). A packer must never decode `sz=L`; the character budget does not need it.
4. **The donation id is written after payment.** `payment_intent_data.metadata.pledge_token` is set when the Session is created. The verified paid notification writes `metadata.donation_id` — the Donation UUID staff use — once intake has recorded the donation, idempotently and best-effort: a failed write is logged and never undoes, replays or reverses the payment, and a retried notification writes the same value.
5. **The id stays out of the donor-visible text.** It is searchable metadata, not receipt copy; the description remains the shipping list.
6. **The text is frozen with the Checkout request** at first create, like the Event name and the amount, and is fitted to Stripe's 1,000-character PaymentIntent description limit with a visible "…". The line item's own limit is 40,000; one text fills both fields, so the smaller binds.
7. **Scope is the pledge Checkout flow.** Auctions settle without a Donation row, Wallet-only pledges never reach Stripe, and admin/external donations are recorded outside Stripe. Historical payments are not backfilled: the Session id already resolves the donation.

## Consequences

- A packer reads the Stripe payment as the shipping list, with the address on the same payment. Our claim records remain the source of truth for what was bought.
- Reaching a payment from a donation is a manual search on `external_id` today; a Stripe deep link in the admin UI would be a separate change.
- A cart of more than roughly 22 physical reward lines would be cut with "…"; the claim records still list every line.
- The only donor-visible change is the description line under the existing "Donation to Event name".
- Two metadata keys become an external contract staff and any future search depend on: `pledge_token`, and `donation_id` once paid.

## Alternatives considered

- **Put the donation id in the description.** An internal id on the donor's receipt, and the receipt is not the staff tool. Rejected.
- **Pre-generate the Donation id at pledge creation.** Removes the after-the-fact write but rewrites intake, duplicate handling and the pooled migration for one field. Rejected.
- **One line item per cart row.** Needs per-row prices that cannot sum to the charge, and multiplies the line-item cap for a cart that ships a handful of items. Rejected.
- **Describe everything the money bought** (rewards, votes, targets). A receipt is not a packing list, and poll entries and claim answers are donor text. Rejected on review: the purpose is shipping traceability.
- **Mark each physical line with `[physical]`.** Every listed line is physical by construction, so the marker was noise. Dropped.
- **Abbreviate option names and values.** Saves characters we do not need at 1,000 and risks a physical mistake. Rejected.
- **Backfill historical PaymentIntents.** Edits live payments with no operational need, because the Session id already resolves the donation. Rejected.
- **Cap at 500 characters** (the first cut, mistakenly taken as Stripe's limit). It could cut a shipping list Stripe would accept. Replaced by the real 1,000-character limit.
