// Central home for client-side UI configuration — timing/defaults that were
// previously duplicated as inline literals across multiple pages. Changing
// one of these values here updates every place it's used.
import { MIN_SPEND_CENTS, MIN_SPEND_DOLLARS } from '@dono/shared';

export { MIN_SPEND_CENTS, MIN_SPEND_DOLLARS };

/** The amount the donate page opens with (#576). */
export const DEFAULT_DONATION_CENTS = 1000;

/** Default amount when a poll share link prefills a vote without ?amount= (#76). */
export const DEFAULT_VOTE_AMOUNT = '1.00';

/** Default amount when a target share link stages a contribution without ?amount= (#521). */
export const DEFAULT_TARGET_AMOUNT = '5.00';

/**
 * Delay before an edited amount for an already-in-cart item (poll option or
 * target) is synced to the cart, so the cart doesn't re-render on every
 * keystroke. See DonateFlow.tsx's PollsStep/TargetsStep.
 */
export const CART_SYNC_DEBOUNCE_MS = 400;

/**
 * How often the "Live / Up next" schedule strip re-fetches GET /api/schedule.
 * #250 D8: the combined strip (schedule + donation acknowledgements) polls
 * ~15 s — faster than the server's ~60 s schedule timetable cache — so an
 * individual acknowledgement plausibly just happened. The strip must keep a
 * constant height across updates so an acknowledgement can replace its
 * content in place.
 */
export const SCHEDULE_POLL_MS = 15000;

/**
 * How long one donation acknowledgement (individual or aggregate) replaces
 * the schedule text before the schedule returns (#250 derived item 3, "a few
 * seconds" from #148).
 */
export const ACK_SLOT_MS = 5000;

/**
 * How often the site-wide banner (`GET /api/banner`) is re-read (#61).
 * "Dismissal & propagation": propagation is by polling on one shared banner
 * cadence — the banner changes rarely, so no faster or separate interval is
 * warranted and no SSE/websocket layer exists.
 */
export const BANNER_POLL_MS = 15000;

/**
 * How often the incentive data (rewards/polls/targets/channels) is refreshed.
 * Refreshes preserve the current on-screen order and never drop items that
 * are in the cart, so a donor's in-progress selection is never disturbed.
 */
export const INCENTIVES_POLL_MS = 15000;

/**
 * How often the navbar's "raised at" Event total (#581) re-reads
 * GET /api/campaign. The incentive cadence: fresh enough during a stream
 * without hammering the totals query.
 */
export const EVENT_TOTAL_POLL_MS = 15000;

/** How long the Event total counts up from its old figure to a higher one. */
export const EVENT_TOTAL_COUNT_UP_MS = 1000;

/** How long the coin and "+$X" gain stay up; the `coin-bounce` / `plus-float` keyframes' length. */
export const EVENT_TOTAL_COIN_MS = 1200;
