import { isAvailableOn, type ScopeChannel } from './incentiveScope.js';

/**
 * "Is this incentive selection still fundable?" One pure rule shared by the donor
 * client (draft repair) and the server (pledge staging, pooled fulfilment,
 * spends, moderator assignments, pool-credit and unused-pool pickers).
 *
 * Callers keep their own policy: throw with an HTTP status, or skip the row.
 * This module only answers eligible / not, with a reason.
 *
 * Poll end boundary (single, deliberate): a poll is ENDED when `now >= ends_at`.
 * At `ends_at == now` it no longer accepts votes or write-ins. A poll with no
 * `ends_at` never ends. Prisma filters must use the complement for "still
 * open": `OR: [{ ends_at: null }, { ends_at: { gt: now } }]`.
 *
 * Scope (ADR-0012): pass a Channel to require availability on it (its own
 * incentives, or shared incentives of its Event). Pass `null` when no Channel
 * is chosen yet: only Shared (Channel-less) incentives pass. Pass `undefined`
 * to skip the scope check (callers that spend a donor's money have already
 * resolved the target).
 */

export type EligibilityScope = ScopeChannel | null | undefined;
type DateLike = Date | string | number | null | undefined;

export type RewardIneligibleReason = 'inactive' | 'out_of_scope' | 'sold_out';
export type TargetIneligibleReason = 'inactive' | 'complete' | 'out_of_scope';
export type PollIneligibleReason = 'inactive' | 'out_of_scope' | 'custom_entries_closed' | 'ended';
export type PollOptionIneligibleReason = 'wrong_poll' | 'rejected';

export type Eligibility<Reason extends string, Extra = object> =
  ({ ok: true } & Extra) | { ok: false; reason: Reason };

interface Scoped {
  channel_id: string | null;
  event_id: string;
}

function inScope(row: Scoped, scope: EligibilityScope): boolean {
  if (scope === undefined) return true;
  if (scope === null) return row.channel_id === null;
  return isAvailableOn(row, scope);
}

/** True when the poll has ended at `now` (`now >= ends_at`). */
export function isPollEnded(ends_at: DateLike, now: Date | number = Date.now()): boolean {
  if (ends_at === null || ends_at === undefined) return false;
  return new Date(now).getTime() >= new Date(ends_at).getTime();
}

/** Active and not ended: the scope-free part of poll eligibility (undo and moderator checks). */
export function isPollOpen(
  poll: { is_active: boolean; ends_at: DateLike },
  now: Date | number = Date.now(),
): boolean {
  return poll.is_active && !isPollEnded(poll.ends_at, now);
}

export interface EligibleReward extends Scoped {
  is_active: boolean;
  quantity_total: number | null;
  quantity_claimed: number;
}

/** Remaining stock (Infinity when unlimited), never negative. */
export function rewardStock(reward: Pick<EligibleReward, 'quantity_total' | 'quantity_claimed'>) {
  return reward.quantity_total === null
    ? Infinity
    : Math.max(0, reward.quantity_total - reward.quantity_claimed);
}

/**
 * Active, available on the Channel, and stock left. `quantity` is the requested
 * quantity clamped to stock; `reserved` is stock already taken by earlier items
 * of the same request. Sold out (clamped quantity 0) is `sold_out`.
 */
export function rewardEligibility(
  reward: EligibleReward,
  scope: EligibilityScope,
  requested = 1,
  reserved = 0,
): Eligibility<RewardIneligibleReason, { quantity: number }> {
  if (!reward.is_active) return { ok: false, reason: 'inactive' };
  if (!inScope(reward, scope)) return { ok: false, reason: 'out_of_scope' };
  const quantity = Math.min(requested, Math.max(0, rewardStock(reward) - reserved));
  if (quantity <= 0) return { ok: false, reason: 'sold_out' };
  return { ok: true, quantity };
}

export interface EligibleTarget extends Scoped {
  is_active: boolean;
  is_complete: boolean;
}

/** Active and not complete: the scope-free part of target eligibility. */
export function isTargetOpen(target: { is_active: boolean; is_complete: boolean }): boolean {
  return target.is_active && !target.is_complete;
}

/** Active, not complete, available on the Channel. */
export function targetEligibility(
  target: EligibleTarget,
  scope: EligibilityScope,
): Eligibility<TargetIneligibleReason> {
  if (!target.is_active) return { ok: false, reason: 'inactive' };
  if (target.is_complete) return { ok: false, reason: 'complete' };
  if (!inScope(target, scope)) return { ok: false, reason: 'out_of_scope' };
  return { ok: true };
}

export interface EligiblePoll extends Scoped {
  is_active: boolean;
  ends_at: DateLike;
  allow_custom_entries: boolean;
}

/**
 * Active, available on the Channel, not ended (see boundary above). With
 * `customEntry`, the poll must also allow write-ins (checked before the end
 * time, so that is the reason reported when both fail).
 */
export function pollEligibility(
  poll: EligiblePoll,
  scope: EligibilityScope,
  now: Date | number = Date.now(),
  options: { customEntry?: boolean } = {},
): Eligibility<PollIneligibleReason> {
  if (!poll.is_active) return { ok: false, reason: 'inactive' };
  if (!inScope(poll, scope)) return { ok: false, reason: 'out_of_scope' };
  if (options.customEntry && !poll.allow_custom_entries)
    return { ok: false, reason: 'custom_entries_closed' };
  if (isPollEnded(poll.ends_at, now)) return { ok: false, reason: 'ended' };
  return { ok: true };
}

/** The option belongs to the poll and was not REJECTED. */
export function pollOptionEligibility(
  option: { poll_id: string; status: string },
  pollId: string,
): Eligibility<PollOptionIneligibleReason> {
  if (option.poll_id !== pollId) return { ok: false, reason: 'wrong_poll' };
  if (option.status === 'REJECTED') return { ok: false, reason: 'rejected' };
  return { ok: true };
}
