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
  readOnly = false,
}: {
  plan: PledgePlan;
  selections?: DraftSelection[];
  defaultTarget?: { id: string; title: string } | null;
  defaultTargetChain?: TargetChain;
  /** Live remaining need per target, so the review can model the target cap (#201). */
  targetRemaining?: Record<string, number>;
  /** The live default-target preview failed; the line falls back to generic. */
  previewError?: boolean;
  /**
   * The read-only pending-payment view and the receipt (#575): the API returns
   * the plan confirmed at checkout, not where the money went, so the target
   * line is always the generic one and never names a target.
   */
  readOnly?: boolean;
}) {
  // Only model the cap when every selected target's live need is known; a stale
  // or empty catalog must not read as "this target is full".
  const cap =
    targetRemaining &&
    plan.selections.every((s) => s.kind !== 'TARGET' || s.target_id in targetRemaining)
      ? previewTargetCap(plan, targetRemaining)
      : null;
  const labelFor = (s: PledgePlan['selections'][number]) =>
    selections.find(
      (i) =>
        i.kind === s.kind &&
        i.target_id === s.target_id &&
        (i.variant_id ?? null) === (s.variant_id ?? null),
    )?.label ??
    s.label ??
    (s.kind === 'POLL_CUSTOM' ? (s.data as { label?: string } | null)?.label : null) ??
    s.target_id;
  const capRowFor = (s: PledgePlan['selections'][number]) =>
    s.kind === 'TARGET' ? (cap?.rows.find((r) => r.target_id === s.target_id) ?? null) : null;
  // A capped row's sibling can absorb a redistributed top-up; use the modeled
  // placement there, the immutable plan everywhere else.
  const addedTo = (s: PledgePlan['selections'][number], index: number) =>
    capRowFor(s)?.auto_cents ??
    plan.top_up_rows.find((r) => r.selection_index === index)?.amount_cents ??
    0;
  const showKey = plan.selections.some((s, i) => !capRowFor(s)?.capped && addedTo(s, i) > 0);
  const picked = (category: PoolCategory) =>
    plan.selections.some((s) => categoryFor(s.kind) === category);
  // A capped row names its remainder only when that money reaches another
  // target: another pick absorbs it, or the Default target list has room.
  // Money no target takes is not mentioned (#575).
  const remainderReachesTargets =
    !!cap &&
    cap.rows.reduce(
      (sum, row) => sum + Math.max(0, row.donor_cents + row.auto_cents - row.intended_cents),
      0,
    ) +
      Math.min(
        cap.continuation_cents,
        defaultTargetChain.reduce((sum, row) => sum + row.remaining_cents, 0),
      ) >
      0;
  // The target line names a target only from the live preview (#575): with no
  // target picked, the whole donation goes toward the stream's current target.
  const currentTargetTitle = defaultTargetChain[0]?.title ?? defaultTarget?.title ?? null;
  const firstTargetTakesItAll =
    (defaultTargetChain[0]?.remaining_cents ?? Infinity) >= plan.pledge_amount_cents;
  const genericTargetLine = (
    <p className="font-body text-sm text-off-white/55" data-testid="review-target-line">
      Your donation also helps fund this stream's targets.
    </p>
  );
  return (
    <>
      {/* One key for every split bar (#575). Hidden from screen readers: each
          amount under a bar carries its own label. */}
      {showKey && (
        <div
          aria-hidden="true"
          className="flex flex-wrap gap-x-6 gap-y-1 mb-3 font-data text-sm"
          data-testid="review-split-key"
        >
          <span className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-sm bg-d-yellow" />
            Your pick
          </span>
          <span className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-sm bg-d-yellow/35" />
            Rest of your donation
          </span>
        </div>
      )}
      {CATEGORIES.filter(picked).map((category) => (
        <section
          key={category}
          aria-label={`${CATEGORY_DISPLAY[category]} review`}
          className="btrl-panel p-4 mb-3"
        >
          <h3 className="font-data font-bold uppercase mb-2">{CATEGORY_DISPLAY[category]}</h3>
          {plan.selections.map((s, index) => {
            if (categoryFor(s.kind) !== category) return null;
            const label = labelFor(s);
            const capRow = capRowFor(s);
            if (capRow?.capped) {
              // The row leads with what the target actually gets (#575): its
              // remaining need. The old two cap paragraphs collapse to one line.
              const placed = capRow.donor_cents + capRow.auto_cents;
              const remainder = capRow.intended_cents - placed;
              return (
                <div key={index} className="mb-2 font-data text-sm">
                  <div className="flex justify-between gap-4">
                    <strong className="min-w-0 break-words">
                      {s.quantity > 1 ? `${s.quantity}× ` : ''}
                      {label}
                    </strong>
                    <strong className="text-d-yellow" data-testid="review-row-total">
                      {fmt(placed)}
                    </strong>
                  </div>
                  <p className="font-body text-sm text-off-white/55" data-testid="review-cap-note">
                    It only needs {fmt(targetRemaining?.[s.target_id] ?? 0)} more.
                    {remainderReachesTargets && remainder > 0
                      ? ` The other ${fmt(remainder)} goes to other targets.`
                      : ''}
                  </p>
                </div>
              );
            }
            const donor = capRow ? capRow.donor_cents : s.amount_cents;
            const added = addedTo(s, index);
            return (
              <div key={index} className="mb-2 font-data text-sm">
                <div className="flex justify-between gap-4">
                  <strong className="min-w-0 break-words">
                    {s.quantity > 1 ? `${s.quantity}× ` : ''}
                    {label}
                  </strong>
                  <strong className="text-d-yellow" data-testid="review-row-total">
                    {fmt(donor + added)}
                  </strong>
                </div>
                {added > 0 && (
                  <div data-testid="review-row-split">
                    <div
                      aria-hidden="true"
                      className="h-2.5 my-1 rounded overflow-hidden bg-d-yellow/35"
                    >
                      <div
                        className="h-full bg-d-yellow"
                        style={{ width: `${(donor / (donor + added)) * 100}%` }}
                      />
                    </div>
                    <div className="flex justify-between gap-4">
                      <strong>
                        <span className="sr-only">Your pick: </span>
                        {fmt(donor)}
                      </strong>
                      <span>
                        <span className="sr-only">Rest of your donation: </span>+{fmt(added)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}
      {!picked('target') &&
        (readOnly || previewError ? (
          genericTargetLine
        ) : currentTargetTitle ? (
          <p className="font-body text-sm text-off-white/55" data-testid="review-target-line">
            Your {fmt(plan.pledge_amount_cents)} also goes toward{' '}
            <strong>{currentTargetTitle}</strong>, this stream's current target
            {firstTargetTakesItAll ? '' : ', and other targets'}.
          </p>
        ) : null)}
      <dl className="btrl-panel p-4 mb-4 font-data text-sm space-y-2">
        <div className="flex justify-between">
          <dt>Donation amount</dt>
          <dd className="text-d-yellow">{fmt(plan.pledge_amount_cents)}</dd>
        </div>
        {plan.wallet_applied_cents > 0 && (
          <>
            <div className="flex justify-between">
              <dt>Wallet credit applied</dt>
              <dd>{fmt(plan.wallet_applied_cents)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>You pay</dt>
              <dd className="text-d-yellow">{fmt(plan.new_money_cents)}</dd>
            </div>
          </>
        )}
        {plan.requires_shipping && (
          <div className="flex justify-between">
            <dt>Shipping</dt>
            <dd>Added at payment; outside the donation</dd>
          </div>
        )}
      </dl>
    </>
  );
}
