import { pollEligibility, type EligibilityScope } from './incentiveEligibility.js';
import type { AutoPollPick } from './pledgePlan.js';

/**
 * The automatic poll pick (#585): with no poll selection and the flags allowing
 * it, one open poll takes just enough poll money to tie its leading option.
 * Both the donor client and the server compute the pick with this one rule from
 * their own live vote snapshot, and the exact plan comparison ties the two
 * together — a changed pick surfaces as the existing "corrected review" step.
 */

type DateLike = Date | string | number | null | undefined;

/** The flag inputs the pick consults; `auto-poll-pick-with-comment` needs `auto-poll-pick`. */
export interface AutoPollPickFlags {
  'auto-poll-pick': boolean;
  'auto-poll-pick-with-comment': boolean;
}

export interface AutoPickOption {
  id: string;
  label: string;
  votes_cents: number;
  /** Only `ACTIVE` options are ever picked. */
  status: string;
}

export interface AutoPickPoll {
  id: string;
  title: string;
  is_active: boolean;
  /** A poll with no end time never ends, so it is never picked. */
  ends_at: DateLike;
  channel_id: string | null;
  event_id: string;
  allow_custom_entries: boolean;
  options: readonly AutoPickOption[];
}

/**
 * One poll, one option, one fixed amount — or nothing:
 *
 * - flags: `auto-poll-pick` gates everything; `auto-poll-pick-with-comment`
 *   only extends it to donations with a comment. The donor's ✕ opt-out (#516)
 *   is NOT consulted here: it removes the money, not the displayed pick, so the
 *   review can still name what it removed. Nothing is recorded when opted out.
 * - poll: the open poll on the donation's Stream or shared (ADR-0012) with the
 *   soonest `ends_at`; polls without an end time are skipped; ties go to the id
 *   order for determinism. Only ONE poll is tried — never a second one.
 * - option: the `ACTIVE` option with the fewest votes; ties go to the first
 *   listed (the donor listing order: votes descending, ties id ascending, the
 *   order the polls API serves).
 * - limit: only enough to tie the leading option (so under $1 works; the amount
 *   is exempt from the $1 selection minimum), never past the poll Pool. Money
 *   left after the tie — and everything when the options are already tied —
 *   stays Unused pool money.
 */
export function planAutoPollPick(input: {
  pledge_amount_cents: number;
  /** The donor picked a poll option or write-in; with a pick nothing here runs. */
  has_poll_selection: boolean;
  /** Any non-blank comment counts; it is never interpreted. */
  comment_present: boolean;
  flags: AutoPollPickFlags;
  polls: readonly AutoPickPoll[];
  /** The donation's Channel (ADR-0012 scope); null offers shared polls only. */
  channel?: EligibilityScope | undefined;
  now?: Date | number | undefined;
}): AutoPollPick | null {
  if (!input.flags['auto-poll-pick']) return null;
  if (input.has_poll_selection) return null;
  if (input.comment_present && !input.flags['auto-poll-pick-with-comment']) return null;
  const now = input.now ?? Date.now();
  const candidates = input.polls
    .filter((poll) => poll.ends_at !== null && poll.ends_at !== undefined)
    .filter((poll) => pollEligibility(poll, input.channel, now).ok)
    .sort(
      (a, b) =>
        new Date(a.ends_at!).getTime() - new Date(b.ends_at!).getTime() || a.id.localeCompare(b.id),
    );
  const poll = candidates[0];
  if (!poll) return null;
  // Listing order (votes descending, ties first listed). The scan keeps the
  // first-listed option on a fewest-votes tie.
  const listed = poll.options
    .filter((option) => option.status === 'ACTIVE')
    .sort((a, b) => b.votes_cents - a.votes_cents || a.id.localeCompare(b.id));
  const first = listed[0];
  if (!first) return null;
  let fewest = first;
  for (const option of listed) if (option.votes_cents < fewest.votes_cents) fewest = option;
  const gap = first.votes_cents - fewest.votes_cents;
  // Already tied (including a new poll with no votes, and a one-option poll):
  // nothing to tie, so no pick and all the money stays Unused pool money.
  if (gap <= 0) return null;
  const amount = Math.min(gap, input.pledge_amount_cents);
  if (amount <= 0) return null;
  return {
    poll_id: poll.id,
    option_id: fewest.id,
    amount_cents: amount,
    label: fewest.label,
    poll_title: poll.title,
  };
}
