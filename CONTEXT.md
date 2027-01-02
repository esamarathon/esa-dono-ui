# CONTEXT

Domain language for esa-dono-ui. Use these words in code, issues, tests and docs. The
"Avoid" column is guidance, not a ban: prefer the defined term so a reader never has to
guess which concept is meant.

## Glossary

| Term                      | Means                                                                                                                                                                                                                                                | Avoid                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| **Event**                 | A charity event: a marathon, or a one-day stream event. Parent of Channels. An admin ends it with an explicit action after deactivating it; deactivating alone does not end it. An ended Event cannot be reactivated unless an admin undoes the end. | occasion, campaign, team campaign                      |
| **Channel**               | One stream within an Event.                                                                                                                                                                                                                          | stream, campaign                                       |
| **Primary channel**       | The Channel an Event routes a donation to when the donation names no Channel. An active Event always has an active one.                                                                                                                              | default channel                                        |
| **Slug**                  | The lowercase, URL- and routing-safe name of an Event or Channel (`esa-summer-2025`), unique across both. Used in `/donate/<event>/<channel>` and AMQP routing keys.                                                                                 | handle, key, short name                                |
| **Event theme**           | The admin-set seasonal look of an Event: `winter`, `summer` or none. It overrides the calendar season site-wide.                                                                                                                                     | seasonal theme, season                                 |
| **Site link**             | An admin-set link to another website, shown to donors in the navbar. It belongs to the whole site, not to an Event; an Event's schedule link is a separate setting of that Event.                                                                    | custom link, menu item, donate link                    |
| **Webhook message**       | One outbound notification that something happened (for example, a donation was made).                                                                                                                                                                | event, webhook event                                   |
| **Destination**           | Where webhook messages are sent: an HTTP URL or a RabbitMQ exchange.                                                                                                                                                                                 | endpoint, event destination                            |
| **Delivery**              | One queued attempt to send one webhook message to one Destination.                                                                                                                                                                                   | job, event delivery                                    |
| **Endpoint failure**      | A send that the receiving side (URL or broker) rejected or did not answer, including every HTTP 4xx. Retried forever, in order (ADR-0007). "Endpoint" here means the receiver, never the Destination record.                                         | error, transient failure                               |
| **Message failure**       | A message that cannot be sent at all (empty or unparseable payload). Marked `FAILED`; the queue moves on.                                                                                                                                            | poison message, permanent failure                      |
| **Donation feed**         | The read surface a consumer uses after missing **webhook messages**. It serves **feed items**, never queued messages.                                                                                                                                | reconciliation endpoint, recovery endpoint, replay API |
| **Feed item**             | One entry of a **Donation feed**: the current state of a **Donation**, shaped like the corresponding **webhook message** but generated on read. No **Delivery**, never sent, no retention limit.                                                     | webhook message, message, event                        |
| **Catch-up**              | What a consumer does after missing **webhook messages**: read **feed items** from a point before the suspected loss.                                                                                                                                 | reconcile, recovery, replay, resync                    |
| **State statement**       | A **webhook message** carrying the current state of one **Donation** or incentive. Identified by that thing's id, so re-stating the same state is the same message.                                                                                  | state message, snapshot                                |
| **Change notification**   | A **webhook message** reporting that something changed, without carrying the new state. Identified by each occurrence.                                                                                                                               | event, update                                          |
| **Tiltify compatibility** | The **webhook messages** and read API that imitate Tiltify, for a consumer that is not yet on **native**. A consumer uses Tiltify compatibility or native, never both; different consumers may use different ones.                                   | compat mode, emulation, bridge mode                    |
| **Native**                | Our own **webhook messages** and API, in our own vocabulary. The intended end state for every consumer.                                                                                                                                              | dono mode                                              |

## Staff queues

Staff work is pull-only: a pending action waits on a staff page until a person notices it. A
**Staff alert** is how staff are told. It is not a **Webhook message** — those go to a
**Destination**, a machine consumer.

| Term               | Means                                                                                                                                                                                                                                                                                         | Avoid                                  |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **Pending action** | A row on a staff page that waits on one person's decision: a poll write-in awaiting approval, a **Payment refund** needing action or failed, a chargeback-flagged claim needing acknowledgement. A count of things a person may want to do is not a pending action.                           | pending item, task, ticket, queue item |
| **Staff alert**    | One outbound ping telling staff that a pending action exists. Best effort: it never delays or fails the write that created the row, and the queue page stays the record of what is pending. It never carries a donor's email where a moderator can see it (moderator routes never return it). | notification, webhook message, ping    |

Fulfilling a **Reward claim** is after-the-Event work and raises no **Staff alert**; the
claim queue is read on its own schedule.

## Credentials and permissions

| Term                | Means                                                                                                                                                                                                                                                                                                      | Avoid                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| **Magic token**     | The bearer secret in a donor's emailed sign-in link, which starts a session after the donor confirms the account. It identifies one **Donor** and never authenticates a machine.                                                                                                                           | login key, session key, donor API key                        |
| **Operational key** | A credential set in the server's environment (`ADMIN_API_KEY`, `MODERATOR_API_KEY`, `METRICS_API_KEY`, `FEED_API_KEY`), sent as `key_<class>_<secret>`. It grants its class's full permissions and exists to bootstrap a deployment and to recover one whose tokens are unusable. Not a **Service token**. | env key, master key, root key, admin password                |
| **Service token**   | A named, revocable credential a machine consumer uses to call this API. It carries a fixed set of **Scopes**, belongs to no **Donor**, is stored hashed, and is disclosed once when created or rotated.                                                                                                    | API key, API token, personal access token, integration token |
| **Scope**           | One named permission a **Service token** carries, written `<surface>:<resource>` (`admin:donations`, `feed:read`). No wildcard, and a scope of one surface never grants another surface's route.                                                                                                           | permission, privilege, grant, role                           |

See `docs/adr/0016-service-token-permission-scopes.md`. The scope list is maintained in
`docs/architecture.md`; these terms carry no scope names of their own.

## Money and incentives

| Term                    | Means                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Avoid                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **Pledge amount**       | The amount a donor commits to at the start of a donation. It sets the size of each Pool. Part of it can be paid with Wallet credit, so it can be more than the money charged.                                                                                                                                                                                                                                                                                                                                                                                                                                             | declared amount, intended amount, top-up                                             |
| **Draft pledge**        | A Pledge amount and incentive selections that the donor has not yet sent to checkout. The donor can leave and resume it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | cart, in-progress pledge                                                             |
| **Pending pledge**      | An immutable pledge sent to checkout, with applied Wallet credit held until payment or confirmed non-payment. Cancellation or expiry alone does not prove non-payment; a late payment needs its original funding, with cash-only admin review if released Wallet credit cannot be reacquired.                                                                                                                                                                                                                                                                                                                             | open pledge, order                                                                   |
| **Pool**                | The budget of one incentive category (rewards, polls or targets) in one pledge. Each Pool equals the Pledge amount, so one dollar can back a reward, a poll vote and a target at the same time.                                                                                                                                                                                                                                                                                                                                                                                                                           | allowance, budget split                                                              |
| **Wallet credit**       | Reusable donation funding belonging to the donor, including Wallet refunds and legacy unspent money. A Pending pledge can hold it; only available Wallet credit is spendable, and it cannot fund physical rewards.                                                                                                                                                                                                                                                                                                                                                                                                        | balance (alone), unallocated donation, credit                                        |
| **Auto-allocation**     | Moving Pool money the donor did not direct to incentives: first to the donor's own selections in that category, then (targets only) to the Default target list, and — with `auto-poll-pick` on and no poll selection — one automatic poll pick (#585): just enough poll money on the open poll ending soonest to tie its leading option. The donor can remove it at review with one ✕ per category (polls, targets, #516); removed money stays Unused pool money. A non-blank comment turns the automatic money off in a category where the donor picked nothing, unless the matching `-with-comment` feature flag is on. | auto-spend, top-up, fallback                                                         |
| **Pool credit**         | Pool money the donor can spend again in one category after an item was reversed or a write-in rejected. The donor sees one total per category across all their pledges in an Event and can spend it on any open item in that category on any Channel in that Event, or shared, except physical rewards. It never becomes Wallet credit. At Event end, poll and target Pool credit becomes Unused pool money; reward Pool credit expires.                                                                                                                                                                                  | re-vote credit, refund, wallet credit                                                |
| **Unused pool money**   | Poll or target Pool money of a pledge that no incentive received and that is neither Pool credit nor Wallet credit — including money the comment rules leave unallocated (#585). The donor cannot spend it. A moderator can assign the whole unused category amount to one open poll option or target of the donation's Channel, or a shared one.                                                                                                                                                                                                                                                                         | unallocated money, leftover, orphan money                                            |
| **Wallet refund**       | Giving a donation back to the donor as Wallet credit. The charity keeps the money, so the Money total does not change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | refund (alone), reversal (alone), forfeit                                            |
| **Payment refund**      | Returning money to the donor's original payment method. The money leaves the charity, so the Money total drops. Used only to cancel a physical reward before its Event ends.                                                                                                                                                                                                                                                                                                                                                                                                                                              | refund (alone), card refund, Stripe refund                                           |
| **Chargeback**          | The bank taking a donation's money back from the charity. The Money total drops.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | dispute (in domain text), reversal (alone)                                           |
| **Shared incentive**    | A reward, poll, target or auction that belongs to an Event but to no Channel. It is available on every Channel of that Event and on no other Event. To use it in a later Event, copy it.                                                                                                                                                                                                                                                                                                                                                                                                                                  | global incentive, unowned incentive                                                  |
| **Default target list** | A Channel's ordered list of targets that receive target-Pool money the donor did not direct, up to each target's remaining need (a target is never funded past its target). Polls have no default list; with `auto-poll-pick` on, a donation with no poll selection gets one automatic poll pick instead (#585).                                                                                                                                                                                                                                                                                                          | default target, fallback target, catch-all                                           |
| **Money total**         | The money raised by a Channel or an Event. Incentive progress is not money: the sum of incentive totals can be more than the money total.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | amount raised (for incentives)                                                       |
| **Milestone**           | A named amount on the Money total of an Event or of one Channel. It is reached while that Money total is at or above the amount, so a Chargeback or Payment refund can un-reach it. It is not an incentive: it has no funding of its own, and donors never select it. An Event milestone is not listed under the Event's Channels.                                                                                                                                                                                                                                                                                        | target, target, stretch target ("Targets" is the target category, never a Milestone) |

## Rewards and options

| Term                | Means                                                                                                                                                                                                                                                                                 | Avoid                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| **Reward variant**  | One sellable unit of a reward: one combination of its option values (`colour=Black, size=Large`), with its own stock sub-cap and its per-donation and per-account caps. A reward with option sets sells only its variants; a reward without them sells a single unit with no options. | option (alone), SKU              |
| **Option set**      | A named axis of choice on a reward (`size`), with its ordered values.                                                                                                                                                                                                                 | property, attribute, option type |
| **Option value**    | One value of an option set (`Large`). The chosen value of every set identifies the Reward variant.                                                                                                                                                                                    | option (alone)                   |
| **Physical reward** | A reward of type physical: it ships, so it needs a shipping address, which only Stripe Checkout collects. The paid Checkout payment carries the **shipping list** of physical rewards and their option values (ADR-0015). Wallet credit and Pool credit cannot fund it.               | physical item, merch, product    |

## Donor-facing display

Donor-facing copy follows these rules; internal code, staff screens and the Tiltify
wire keep the glossary words above (decided in the donation-experience feedback
consolidation map, ticket "Terminology: donate/Stream 1/Stream 2/incentives/bid wars/
reward keywords"):

- Donors read **donate** as the verb and the money word ("Donate", "Donation amount").
  Donor copy never says "contribute" or "contribution". **Pledge** is internal
  (Draft pledge, Pending pledge, Pledge amount) and is not shown to donors.
- **Pool** is internal in the donate flow and on the receipt: donors read the category
  word alone ("Rewards", "Polls", "Targets"). **Pool credit** is a donor-facing term: the
  wallet page shows it and the Help page explains it (#575).
- The Channels of a live Event display as **Stream 1**, **Stream 2**, … — neutral
  ordinals, never "Main"/"Bonus". Descriptive text belongs in the channel description,
  not the name.
  Donor copy says **Stream** wherever it means a Channel ("Choose a stream"); **Channel**
  is the internal and staff word (#575).
- Category display words are **Rewards**, **Polls** and **Targets** on every screen,
  donor and staff alike (#510). "Targets" takes the Tiltify wire's name for the category
  (its `targets` list; the wire's `target` field stays the amount, `target_cents` in
  code). The code word is target/FundTarget too: identifiers, route paths and API field
  or value names — and the Default target list displays as the "Default target list".
  "Fund goals" and "goals" (the retired display words), "bid war" and "incentives" (for
  the target category) are community words the help page may acknowledge but not adopt.
- A **donation acknowledgement** is the donor strip's brief note that a donation
  happened: the donor's display name and amount ("Sam donated $25.00", a blank
  name reads "Anonymous"), or an aggregate count during a burst ("3 donations in
  the last minute"). It never shows the donor's comment and does not announce
  itself to screen readers.
- Reward type words (digital, physical, shoutout, custom) carry an in-place definition
  in the reward's dialog, sourced from one shared copy set the Help page also renders.
- A CUSTOM reward's answer is **required** when staff set a Custom Label (its answer
  field label); the fallback "Additional info" answer and the shoutout message are
  optional. A required answer is rejected blank on the client and with a 400 at every
  claim entry point (pledge, direct claim, Pool-credit spend). Every collected claim
  answer — including the shoutout message — is capped at 200 characters with a
  visible counter.
- The donor's reusable donation funding reads **wallet credit** (never "wallet
  balance"). The wallet unlock is described as **the link in your donation email**
  (never "magic link"); staff copy keeps "magic link". Donor-facing copy uses sentence
  case and a 14px minimum text size (copy/label/typography cleanup ticket).
- The **Event theme** (`winter`, `summer` or none, set on the Event) replaces the
  calendar season site-wide for the `seasonal` and `default` theme variants; the
  `colorblind` variant never takes a seasonal swap. With no Event theme, `seasonal`
  gets the calendar season for the month and `default` stays base. `seasonal` is
  the default choice for a donor who has not chosen; `default` displays as
  **standard** and is the opt-out of the seasonal changes; `colorblind` displays
  as **colorblind**.
- Donate entry: `/donate` asks the donor to choose an Event when 2+ Events are
  active (name, theme and stream count per card), starts the flow at once when
  exactly one is active, and shows one closed state with no donation controls when
  none is. One donate flow binds to exactly one Event for the session and offers
  only that Event's Channels and incentives.
- The bound Event is named wherever the donor commits money: the flow header, the
  review line above the pay button ("You are donating to **Event name**"), the
  Stripe checkout line item ("Donation to Event name") and the wallet email body.
  The pay button shows the amount only. The line item's description is the
  **shipping list**: the physical rewards and their option values, so the payment
  itself says what to send (ADR-0015).

## Theme colour roles

The theme colours follow the ESA Marathon brand kit:
`marketing/references/brand-kit/ESA-Marathon-Brand-Essentials.pdf` (a short extract
of Brand Guide v3.0 — the full guide wins on any conflict) and the machine-readable
roles and generated per-theme palettes in `marketing/seasonal-logos/` (`palettes.py`,
`kits/*/_Palette.json`). The role words, used in code comments, issues and PRs:

| Term                         | Means                                                                                           |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| **Gold**                     | The moving value (money raised) and the one call to action.                                     |
| **Deep Gold**                | Hover/pressed gold, and the web's warn tone.                                                    |
| **Royal Purple**             | Secondary actions, links and focus; the web takes a `readable()` tint where the ground is dark. |
| **Deep Purple**              | Hover/pressed purple. Never text.                                                               |
| **Off-white**                | Text on dark; the identity's only light ground.                                                 |
| **Keyline Plum**             | The cube's keyline; plates and dark fills; the ink on light grounds.                            |
| **Word Plum**                | The wordmark's outline, and panel fills.                                                        |
| **Tick Cream**               | Major ticks and static reference values (a target amount); never text on white.                 |
| **Neon Lavender**            | Minor ticks, marks and separators. Never text.                                                  |
| **Carbon**                   | The older ground, still open for print (`#191919`).                                             |
| **ESA_GROUND**               | The stream and web ground (`#141118`).                                                          |
| **Finish green / error red** | FIXED status colours (`#5cbd7d` / `#fc1c67`); never seasonal.                                   |

Seasonal themes apply their kit's full twelve roles: winter Aurora (night) and Ski
(day), summer NightDrive (night) and Beach (day). NeonCity (S17) is not adopted. The
base theme keeps the ESA Marathon palette. The **colorblind** variant paints each
kit's **colour-blind-mode** palette (the `colour-blind-mode` block of the generated
palettes: Finish Green `#6acda4` and the kit's moved Gold / Royal Purple / Deep Gold
/ Deep Purple roles, every meaning-carrying pair ≥ ΔE 15 under protanopia,
deuteranopia and tritanopia; Error Red never moves). A kit value changes in
`marketing` first —
the app consumes the generated palettes and never forks their values;
`client/test/theme-token-guard.test.ts` keeps literal colours inside
`client/src/index.css`.

## "Event" versus "webhook message"

**Event** always means the charity event. A notification sent to a Destination is a
**webhook message**, and its kind is its **message type** (`donation.created`,
`incentive.enabled`, …). Code under `server/services/webhooks/` uses "message", and an
ESLint warning flags new `Event`-named identifiers there.

Exceptions, because they are external contracts:

- HTTP header `X-Webhook-Event` and AMQP header `x-webhook-event`.
- Admin API field `event_types` on a Destination, and the delivery-log field `event_type`.
- Database column `event_type` (mapped to `message_type` in Prisma).

"Webhook event" is the industry term for these, so outside consumers are not confused by it.

See `docs/adr/0006-webhook-vocabulary.md`.

## Event and Channel identity

- An **Event** contains one or more **Channels**. Every Channel belongs to exactly one Event.
- Every incentive belongs to exactly one Event, and optionally to one Channel of it. Without a Channel, it is a **Shared incentive** (`docs/adr/0012-shared-incentives-belong-to-an-event.md`).
- Ids are UUIDs.
- A **slug** cannot change while its Event or Channel is active. Overlays bind to it, and published links contain it.

See `docs/adr/0008-event-channel-identity.md`.

## Tiltify mapping

Destinations with the Tiltify-compatible payload format (ADR-0009) speak Tiltify's words:

| Tiltify                         | Ours                                            |
| ------------------------------- | ----------------------------------------------- |
| team campaign (`team_event_id`) | **Event**                                       |
| campaign (`campaign_id`)        | **Channel**                                     |
| donation                        | **Donation** (routed to a Channel)              |
| reward claim                    | **RewardClaim** (one per unit)                  |
| poll / poll option              | **Poll** / **PollOption**                       |
| target                          | **FundTarget** (target)                         |
| milestone                       | **Milestone**                                   |
| fact (`total_amount_raised`)    | the money total of a Channel or an Event        |
| `donor_name: "Anonymous"`       | no display name, **or** hidden from the overlay |

**Hidden from overlay** (`hidden_from_overlay`) is not the same as **moderated**. Hidden removes the donor's name and message from the stream. Moderated only records that a person reviewed the donation.
