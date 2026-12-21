# ADR-0014: Tiltify Compatibility Reproduces the Bridge's Output

**Date:** 2026-12-18

**Status:** Accepted. Implemented in esa-dono-ui#493, except the money format of a donation, which waits for a recorded Tiltify example (Decision 1). Amended 2026-12-18: Decision 8 (targets stay in `targets`) and Decision 9 (milestones are served, esa-dono-ui#499).

**Related:** [ADR-0009](0009-tiltify-compatible-messages.md) (§2 field details superseded), [ADR-0010](0010-tiltify-compatible-rest-api.md) (§2 superseded; §4 superseded for milestones), [ADR-0012](0012-shared-incentives-belong-to-an-event.md) (Decision 4 confirmed), esamarathon/esa-dono-ui#491, esamarathon/esa-layouts-v2#20, esamarathon/kollekt#53. Vocabulary: `CONTEXT.md` (**Tiltify compatibility**, **Native**, **Shared incentive**, **Milestone**).

## Context

Kollekt and esa-layouts-v2 were written against ESA's ESATiltifyBridge, which serves Tiltify's REST objects and publishes Tiltify's donation and campaign objects on RabbitMQ. **Tiltify compatibility** exists so that these consumers need as few code changes as possible. ADR-0009 and ADR-0010 §2 chose "the fields the consumers read plus cheap neighbouring fields". That leaves gaps that a consumer only finds when it starts reading another field. Compared with the bridge on 2026-12-18:

- **Campaigns.** The bridge returns about 30 fields; we return 10. A stream has `team_id: null` and `team_campaign_id` set to its team campaign. Our Channel has `team_id` set to its Event and no `team_campaign_id`. Kollekt builds Tiltify links from `team_id`.
- **Rewards and polls.** We lack `highlighted`, `image`, `starts_at`, `ends_at`, `fair_market_value`, `legacy_id`, poll `target`, and the options' timestamps and `legacy_id`. Kollekt's models declare `Highlighted` and `LegacyId`.
- **Messages.** Our donation lacks `legacy_id`, `sustained` and `fundraising_event_id`. Our totals message has 4 fields, while the bridge sends the full campaign object. The bridge writes whole amounts as `"50"`; we write `"50.00"`.

Separately, a shared incentive was listed under its Event and under every Channel (ADR-0012 Decision 4), and both consumers break on that (#491). Real Tiltify was checked through the bridge with test team campaign "CH3 Parent Event" and two streams:

- **A team incentive shared with its streams is listed under the team and under every stream**, with one id and an identical body. A team poll that was not shared stayed in the team list only.
- **Sharing is set per incentive.** Before sharing was turned on, no stream listed any team item.
- **A stream serves a shared team poll by id** (`campaign/{streamId}/polls/{pollId}` returns 200). It returns 404 for an unshared one.
- **Milestones were not repeated in any stream.** No campaign that was checked had targets.
- **Tiltify can no longer create targets** (checked in the Tiltify dashboard, 2026-12-18). It offers only milestones for targets. The API still defines `campaign/{id}/targets`, and the bridge returns `[]` there for every test campaign. A Tiltify milestone has no `amount_raised`: it is a threshold on the campaign's whole total.

## Decision

1. **Tiltify compatibility reproduces the bridge's output.** Every route and message carries every field the bridge sends, with the same name, type and meaning.
   - Where we have an equivalent, we fill it: `url` and `donate_url` point to our donate page (`APP_BASE_URL`), and `target` is the total of the Event's or Channel's targets.
   - Where we have no equivalent, the field gets the value Tiltify uses for "none": `null`, `0`, `false` or an empty image.
   - Money strings use Tiltify's format. Recorded: a counted amount (raised) has 2 places (`"0.00"`); an entered amount (a cost, a target) has no trailing zeros (`"50"`, `"12.5"`). A donation amount keeps 2 places until a recorded Tiltify example says otherwise.
   - We keep only the extensions that add information without changing a Tiltify field: `amount.value_cents`, `poll_votes` and `target_contributions`.
   - A contract test compares every route and message with recorded, cleaned bridge responses for field names and types.
   - This supersedes ADR-0010 §2 and the field details of ADR-0009 §2.
2. **Shared incentives are listed like shared Tiltify team incentives.** ADR-0012 Decision 4 stays: a shared incentive is listed under the Event and under every Channel, with the same id and body. Channel `polls/{poll_id}` serves it. A consumer that breaks on a shape real Tiltify produces is fixed in the consumer.
3. **Identity follows Tiltify.**
   - A Channel has `team_id: null` and `team_campaign_id` set to its Event.
   - An Event has `team_id: null`, because we have no Tiltify team.
4. **The totals message carries the `campaigns/{id}` object**, built by the same code as the route.
5. **The `tracker` exchange messages are not provided.** These are `{event}.donation.{id}.fully_processed` and `{event}.donation_total.updated`. Only the retired esa-layouts v1 and mq-repeater read them.
6. **Consumer fixes:**
   - esa-layouts-v2 keeps each poll and target id once across the team and stream lists, and shows targets from both `targets` lists (esa-layouts-v2#20).
   - Kollekt looks up existing rewards and polls by id across all campaigns, as it already does for targets and single polls (kollekt#53).
7. **Tiltify compatibility stays until both consumers have run one full Event on native.** Removing it is a separate decision. Until then it gets fixes, not features.
8. **Targets stay in `targets`, as an ESA extension** (amended 2026-12-18). Real Tiltify no longer produces targets, so this is the one place where we serve something the bridge does not. We keep it because:
   - A target has its own funding (`target_contributions`, its own `amount_raised`). That is what a Tiltify target was and a milestone is not.
   - `targets` is still a defined Tiltify route and shape, and Kollekt already reads it.
   - `milestones` stays `[]` (ADR-0010 §4).
   - esa-layouts-v2 reads only milestones, because that matches today's Tiltify. To show our targets on Tiltify compatibility it must also read `targets` (esa-layouts-v2#20); on native it reads targets directly.
9. **Milestones are served** (amended 2026-12-18, esa-dono-ui#499). We now have **Milestones**: a named amount on the Money total of an Event or of one Channel, with no funding of its own. That is what a Tiltify milestone is, so Decision 1 applies: `campaign/{id}/milestones` serves them, and Decision 8's "`milestones` stays `[]`" no longer holds.
   - This is the one feature added to Tiltify compatibility under Decision 7. It adds no route or shape: the route already exists, and only its contents change.
   - An Event's milestones are listed under the Event only, never under its Channels, as the bridge showed.
   - Fields, types and the listing of inactive milestones follow a recorded bridge fixture (`milestones.json`), like every other route.
   - No webhook message is emitted for a milestone, in either payload format. Reached is computed from the Money total, which consumers already receive.

## Considered Options

- **Keep the field subset of ADR-0010 §2.** It costs less now, but each consumer change risks a field we do not send. Rejected.
- **List shared rewards and polls under the Event only** (the first version of #492). No consumer would need to change. But that is the shape of a team incentive that is _not_ shared, and both consumers would still break on real Tiltify sharing. Rejected.
- **Serve targets as milestones.** The overlay measures a milestone against the stream's money total, not against the target's own `amount_raised`. Rejected.
- **Emit the `tracker` messages.** They have no current consumer. Rejected.
- **Keep `milestones` empty** (Decision 9), as Decision 7 asks. The overlay would show no milestones on Tiltify compatibility, although we have them. Rejected.
- **Emit a `milestone.reached` message** (Decision 9). A refund or chargeback can drop the Money total below the amount again, so the message could later be wrong. Rejected.
- **Drop targets from Tiltify compatibility** (Decision 8), because real Tiltify no longer has targets. It would match the bridge exactly, but Kollekt's target redeems would stop, and the overlay would show no targets until it runs on native. Rejected.

## Consequences

- Until Decisions 1, 3 and 4 land, the API keeps today's field subset.
- Decision 3 changes a visible response field. Kollekt only loses a Tiltify link that never worked for us.
- Until esa-layouts-v2#20 lands, an overlay on Tiltify compatibility shows a shared poll twice and no targets.
- The contract test has no recorded bridge `targets` fixture and cannot get one: target fields follow Kollekt's `TiltifyTarget` model, which was written against the bridge when targets existed (Decision 8).
- Until Kollekt's fix lands, an Event with two or more Channels must not have shared rewards or polls: Kollekt fails its sync on the duplicate id. Shared targets are not affected.
- Kollekt sees an Event's milestones only if its admin adds the Event's id as a campaign. It learns only Channels from donations (ADR-0010) (Decision 9).
- esa-layouts-v2 shows only the Event's milestones, measured against the Event's Money total. A Channel's milestones are served, but the overlay does not read them (Decision 9).
- A consumer on native is unaffected.
