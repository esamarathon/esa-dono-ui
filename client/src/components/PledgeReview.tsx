import { previewTargetCap, type PledgePlan, type PoolCategory } from '@dono/shared';
import { CATEGORY_DISPLAY } from '../lib/categoryWords';
import type { DraftSelection } from '../types';

type TargetChain = Array<{ id: string; title: string; remaining_cents: number }>;

const CATEGORIES: PoolCategory[] = ['reward', 'poll', 'target'];
function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}
function categoryFor(kind: string): PoolCategory {
  return kind === 'REWARD' ? 'reward' : kind === 'TARGET' ? 'target' : 'poll';
}

/** Pending review uses only the immutable server plan, never live catalog prices. */
export default function PledgeReview({
  plan,
  selections = [],
  defaultTarget,
  defaultTargetChain = [],
  targetRemaining,
  previewError = false,
}: {
  plan: PledgePlan;
  selections?: DraftSelection[];
  defaultTarget?: { id: string; title: string } | null;
  defaultTargetChain?: TargetChain;
  /** Live remaining need per target, so the review can model the target cap (#201). */
  targetRemaining?: Record<string, number>;
  previewError?: boolean;
}) {
  // Only model the cap when every selected target's live need is known; a stale
  // or empty catalog must not read as "this target is full".
  const cap =
    targetRemaining &&
    plan.selections.every((s) => s.kind !== 'TARGET' || s.target_id in targetRemaining)
      ? previewTargetCap(plan, targetRemaining)
      : null;
  const targetTitle = (id: string) =>
    selections.find((item) => item.kind === 'TARGET' && item.target_id === id)?.label ??
    defaultTargetChain.find((row) => row.id === id)?.title ??
    defaultTarget?.title ??
    id;
  return (
    <>
      {CATEGORIES.map((category) => (
        <section
          key={category}
          aria-label={`${CATEGORY_DISPLAY[category]} review`}
          className="btrl-panel p-4 mb-3"
        >
          <h3 className="font-data font-bold uppercase mb-2">{CATEGORY_DISPLAY[category]} Pool</h3>
          {plan.selections.map((s, index) => {
            if (categoryFor(s.kind) !== category) return null;
            const auto =
              plan.top_up_rows.find((r) => r.selection_index === index)?.amount_cents ?? 0;
            const label = selections.find(
              (i) =>
                i.kind === s.kind &&
                i.target_id === s.target_id &&
                (i.variant_id ?? null) === (s.variant_id ?? null),
            )?.label;
            return (
              <div key={index} className="mb-2 font-data text-sm">
                <span>
                  {s.quantity > 1 ? `${s.quantity}× ` : ''}
                  {label ??
                    s.label ??
                    (s.kind === 'POLL_CUSTOM'
                      ? (s.data as { label?: string } | null)?.label
                      : null) ??
                    s.target_id}
                </span>
                <span className="ml-3">
                  {fmt(s.amount_cents)}
                  {auto > 0 && (
                    <>
                      {' '}
                      + {fmt(auto)} auto ={' '}
                      <span className="font-bold" data-testid="review-row-total">
                        {fmt(s.amount_cents + auto)}
                      </span>
                    </>
                  )}
                </span>
              </div>
            );
          })}
          {plan.top_up_rows.some(
            (r) =>
              r.amount_cents > 0 &&
              categoryFor(plan.selections[r.selection_index]!.kind) === category,
          ) && (
            <p className="font-body text-sm text-off-white/55" data-testid="review-auto-note">
              Auto: assigned automatically from your unused Pool, in proportion to your selections.
            </p>
          )}
          {category === 'reward' && (
            <p className="font-body text-sm text-off-white/55">
              Unused reward Pool:{' '}
              {fmt(Math.max(0, plan.pledge_amount_cents - plan.usage_cents.reward))}. Not returned
              as wallet credit.
            </p>
          )}
          {category === 'poll' && plan.usage_cents.poll === 0 && (
            <p className="font-body text-sm text-off-white/55">
              Unused poll money: {fmt(plan.pledge_amount_cents)}. Polls have no default.
            </p>
          )}
          {category === 'target' &&
            cap?.rows.map((row) =>
              row.capped ? (
                <p
                  key={row.target_id}
                  aria-label="Target cap"
                  className="font-body text-sm text-off-white/55"
                >
                  {targetTitle(row.target_id)} is capped at {fmt(row.donor_cents + row.auto_cents)}{' '}
                  of {fmt(row.intended_cents)}: it only needs{' '}
                  {fmt(targetRemaining?.[row.target_id] ?? 0)} more. The rest continues as{' '}
                  <span aria-label="Locked auto-allocation">auto (locked)</span>.
                </p>
              ) : null,
            )}
          {category === 'target' && (cap?.continuation_cents ?? 0) > 0 && (
            <p className="font-body text-sm text-off-white/55">
              {fmt(cap!.continuation_cents)} continues to your other targets in proportion, then the
              Channel's default target
              {defaultTargetChain.length ? ` (now: ${defaultTargetChain[0]!.title})` : ''}; anything
              no target can take becomes Unused pool money.
            </p>
          )}
          {category === 'target' && plan.usage_cents.target === 0 && (
            <p className="font-body text-sm text-off-white/55">
              {fmt(plan.pledge_amount_cents)}{' '}
              <span aria-label="Locked auto-allocation">auto (locked)</span> — the Channel's current
              default target
              {defaultTarget && defaultTargetChain.length
                ? ` (now: ${defaultTargetChain
                    .slice(0, 2)
                    .map((row) => `${row.title}, ${fmt(row.remaining_cents)} to its target`)
                    .join('; then ')})`
                : defaultTarget
                  ? ` (now: ${defaultTarget.title})`
                  : previewError
                    ? ' (live preview unavailable)'
                    : ' (now: no eligible target; Unused pool money)'}
              . A target is never funded past the amount it needs. The destination may change when
              your payment completes.
            </p>
          )}
          {category !== 'reward' && plan.usage_cents[category] > 0 && (
            <p className="font-body text-sm text-off-white/55">
              Selections are subject to availability when payment completes.
            </p>
          )}
          {category !== 'reward' && (
            <p className="font-body text-sm text-off-white/55">
              Unused pool money does not become spendable wallet credit.
            </p>
          )}
        </section>
      ))}
      <dl className="btrl-panel p-4 mb-4 font-data text-sm space-y-2">
        <div className="flex justify-between">
          <dt>Donation amount</dt>
          <dd className="text-d-yellow">{fmt(plan.pledge_amount_cents)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>Wallet credit applied</dt>
          <dd>{fmt(plan.wallet_applied_cents)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>New money charged</dt>
          <dd className="text-d-yellow">{fmt(plan.new_money_cents)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>Shipping (separate)</dt>
          <dd>
            {plan.requires_shipping
              ? 'Added at payment; outside the donation and Pools'
              : 'No shipping'}
          </dd>
        </div>
      </dl>
    </>
  );
}
