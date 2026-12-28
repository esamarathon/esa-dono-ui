import { type ReactNode } from 'react';
import {
  previewTargetCap,
  type AutoOptOutCategory,
  type PledgePlan,
  type PoolCategory,
} from '@dono/shared';
import { CATEGORY_DISPLAY, CATEGORY_TABS } from '../lib/categoryWords';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import type { PublicFeatureFlags } from '../api/featureFlags';
import type { DraftSelection } from '../types';

type TargetChain = Array<{ id: string; title: string; remaining_cents: number }>;

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}
function categoryFor(kind: string): PoolCategory {
  return kind === 'REWARD' ? 'reward' : kind === 'TARGET' ? 'target' : 'poll';
}

export type PledgeReviewProps = {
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
  /**
   * The editable review only (#516): remove or restore one category's automatic
   * money. One ✕ per category (polls, targets); without this prop the review
   * shows no ✕ and no undo, as the read-only pending view and the receipt do.
   */
  onAutoOptOutChange?: (category: AutoOptOutCategory, optedOut: boolean) => void;
  /**
   * A non-blank donor comment (#585): it turns the automatic money off in a
   * category the donor picked nothing in, unless a `-with-comment` flag says
   * otherwise — so the review shows no automatic row there.
   */
  commentPresent?: boolean;
  /**
   * The D2 review step (#576 decision 8) splits the review: the incentive rows
   * stay here (left column) and PledgeTotals moves into the payment column.
   * The read-only pending view and the receipt keep the one-column form.
   */
  totals?: boolean;
};

/**
 * The review's rows as a list: an empty list means there is nothing to review,
 * so a caller can lay out its page without a review column. Pending review uses
 * only the immutable server plan, never live catalog prices.
 */
export function reviewBlocks(
  plan: PledgePlan,
  {
    selections = [],
    defaultTarget,
    defaultTargetChain = [],
    targetRemaining,
    previewError = false,
    readOnly = false,
    onAutoOptOutChange,
    commentPresent = false,
    totals = true,
    flags,
  }: Omit<PledgeReviewProps, 'plan'> & { flags: PublicFeatureFlags },
): ReactNode[] {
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
  // The donor removed this category's automatic money (#516): only the typed
  // amounts count. Plans stored before the opt-out read as both false.
  const optOut = plan.auto_opt_out ?? { poll: false, target: false };
  const editable = !!onAutoOptOutChange;
  /** The comment turns this category's automatic money off (#585). A confirmed
   *  plan carries its own decisions — a stored poll pick was made, and the target
   *  decision rides beside it — so today's flags never rewrite a receipt. */
  const commentOff = (category: AutoOptOutCategory) =>
    readOnly
      ? category === 'target' && plan.comment_stops_target === true
      : commentPresent &&
        (category === 'poll'
          ? // The poll pick never reaches the plan when a comment suppresses it;
            // this guard only covers a plan computed before the comment was typed.
            !flags['auto-poll-pick-with-comment']
          : !flags['auto-target-pick-with-comment']);
  /** Automatic money the ✕ removes / the undo restores: the Pool money the
   *  donor did not direct (the top-ups, the automatic poll pick, or the
   *  automatic target row). The poll pick adds only its tie amount, never the
   *  whole Pool. */
  const removedCents = (category: AutoOptOutCategory) =>
    category === 'poll' && plan.auto_poll_pick
      ? plan.auto_poll_pick.amount_cents
      : Math.max(0, plan.pledge_amount_cents - plan.usage_cents[category]);
  const categoryWord = (category: AutoOptOutCategory) => CATEGORY_DISPLAY[category].toLowerCase();
  const removeName = (category: AutoOptOutCategory) =>
    `Remove the money added automatically to your ${categoryWord(category)}`;
  const undoName = (category: AutoOptOutCategory) =>
    `Undo: restore the money added automatically to your ${categoryWord(category)}`;
  /** After ✕ the review keeps showing the removed amount with an undo (#516).
   *  It never says where the money goes. */
  const removedLine = (category: AutoOptOutCategory) => (
    <p
      key={`removed-${category}`}
      className="font-body text-sm text-off-white/55 mb-2"
      data-testid={`review-auto-removed-${category}`}
    >
      Removed {fmt(removedCents(category))} that was added automatically.{' '}
      <button
        type="button"
        className="underline"
        onClick={() => onAutoOptOutChange?.(category, false)}
        aria-label={undoName(category)}
        data-testid={`review-auto-undo-${category}`}
      >
        Undo
      </button>
    </p>
  );
  const removeButton = (category: AutoOptOutCategory) => (
    <button
      type="button"
      className="shrink-0 btrl-button btrl-button-outline px-2 py-0.5 leading-none"
      onClick={() => onAutoOptOutChange?.(category, true)}
      aria-label={removeName(category)}
      title={removeName(category)}
      data-testid={`review-auto-remove-${category}`}
    >
      <span aria-hidden="true">✕</span>
    </button>
  );
  // A capped row names its remainder only when that money reaches another
  // target: another pick absorbs it, or the Default target list has room.
  // Money no target takes is not mentioned (#575), and with the target opt-out
  // the excess reaches no target at all, so the review never says it does (#516).
  // The list still holds the donor's own targets; their room is spent already.
  let movedCents =
    !cap || optOut.target
      ? 0
      : cap.rows.reduce(
          (sum, row) => sum + Math.max(0, row.donor_cents + row.auto_cents - row.intended_cents),
          0,
        ) +
        Math.min(
          cap.continuation_cents,
          defaultTargetChain
            .filter((row) => !cap.rows.some((picked) => picked.target_id === row.id))
            .reduce((sum, row) => sum + row.remaining_cents, 0),
        );
  /** What each capped row's remainder really moves, in row order. */
  const movedFrom = new Map<string, number>();
  for (const row of cap?.rows ?? []) {
    const moved = Math.min(
      movedCents,
      Math.max(0, row.intended_cents - row.donor_cents - row.auto_cents),
    );
    movedFrom.set(row.target_id, moved);
    movedCents -= moved;
  }
  // The target line names a target only from the live preview (#575): with no
  // target picked, the whole donation goes toward the stream's current target.
  const currentTargetTitle = defaultTargetChain[0]?.title ?? defaultTarget?.title ?? null;
  const firstTargetTakesItAll =
    (defaultTargetChain[0]?.remaining_cents ?? Infinity) >= plan.pledge_amount_cents;
  const genericTargetLine = (
    <p
      key="generic-target-line"
      className="font-body text-sm text-off-white/55"
      data-testid="review-target-line"
    >
      Your donation also helps fund this stream's targets.
    </p>
  );
  const blocks: ReactNode[] = [];
  // One key for every split bar (#575). Hidden from screen readers: each amount
  // under a bar carries its own label.
  if (showKey)
    blocks.push(
      <div
        key="split-key"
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
      </div>,
    );
  blocks.push(
    ...CATEGORY_TABS.map((t) => t.category)
      .filter(picked)
      .map((category) => (
        <section
          key={category}
          aria-label={`${CATEGORY_DISPLAY[category]} review`}
          className="btrl-panel p-4 mb-3"
        >
          <div className="flex items-center justify-between gap-4 mb-2">
            <h3 className="font-data font-bold uppercase">{CATEGORY_DISPLAY[category]}</h3>
            {category !== 'reward' &&
              editable &&
              !optOut[category] &&
              removedCents(category) > 0 &&
              removeButton(category)}
          </div>
          {category !== 'reward' && optOut[category] && editable && removedLine(category)}
          {plan.selections.map((s, index) => {
            if (categoryFor(s.kind) !== category) return null;
            const label = labelFor(s);
            const capRow = capRowFor(s);
            if (capRow?.capped) {
              // The row leads with what the target actually gets (#575): its
              // remaining need. The old two cap paragraphs collapse to one line.
              const placed = capRow.donor_cents + capRow.auto_cents;
              const moved = movedFrom.get(s.target_id) ?? 0;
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
                    {moved > 0
                      ? ` ${moved < capRow.intended_cents - placed ? '' : 'The other '}${fmt(moved)} goes to other targets.`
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
      )),
  );
  // The automatic poll pick (#585): fixed at createPledge, so the row names its
  // option even read-only. The ✕ and undo are the ones from (#516).
  const autoPollRow =
    plan.auto_poll_pick &&
    (optOut.poll ? (
      editable ? (
        removedLine('poll')
      ) : null
    ) : commentOff('poll') ? null : (
      <div
        key="auto-poll-row"
        className="flex items-start justify-between gap-4"
        data-testid="review-auto-poll-row"
      >
        <p className="font-body text-sm text-off-white/55">
          Your {fmt(plan.auto_poll_pick.amount_cents)} also goes toward{' '}
          <strong>{plan.auto_poll_pick.label}</strong> in{' '}
          <strong>{plan.auto_poll_pick.poll_title}</strong>.{' '}
          <span className="font-data text-xs uppercase tracking-wide text-off-white/45">
            (auto-assigned)
          </span>
        </p>
        {editable && removeButton('poll')}
      </div>
    ));
  if (autoPollRow) blocks.push(autoPollRow);
  // With no target picked, the automatic target row carries the whole target
  // Pool to the Default target list and the auto-target-fallback step; its ✕ is
  // the targets category's one ✕ (#516). A comment turns this row off (#585)
  // until `auto-target-pick-with-comment` says otherwise.
  const autoTargetRow =
    !picked('target') &&
    (optOut.target ? (
      editable ? (
        removedLine('target')
      ) : null
    ) : commentOff('target') ? null : readOnly ? (
      genericTargetLine
    ) : previewError || currentTargetTitle ? (
      <div
        key="auto-target-row"
        className="flex items-start justify-between gap-4"
        data-testid="review-auto-target-row"
      >
        <p className="font-body text-sm text-off-white/55" data-testid="review-target-line">
          {previewError || !currentTargetTitle ? (
            <>Your donation also helps fund this stream's targets.</>
          ) : (
            <>
              Your {fmt(plan.pledge_amount_cents)} also goes toward{' '}
              <strong>{currentTargetTitle}</strong>, this stream's current target
              {firstTargetTakesItAll ? '' : ', and other targets'}.
            </>
          )}{' '}
          <span className="font-data text-xs uppercase tracking-wide text-off-white/45">
            (auto-assigned)
          </span>
        </p>
        {editable && removeButton('target')}
      </div>
    ) : null);
  if (autoTargetRow) blocks.push(autoTargetRow);
  if (totals) blocks.push(<PledgeTotals key="totals" plan={plan} />);
  return blocks;
}

/** Pending review uses only the immutable server plan, never live catalog prices. */
export default function PledgeReview({ plan, ...rest }: PledgeReviewProps) {
  const { flags } = useFeatureFlags();
  return <>{reviewBlocks(plan, { ...rest, flags })}</>;
}

/**
 * The review's totals (#575 copy, kept): the donation amount always; wallet
 * and shipping rows only when they apply. The D2 review step renders it in the
 * payment column beside the rows (#576 decision 8).
 */
export function PledgeTotals({ plan }: { plan: PledgePlan }) {
  return (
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
  );
}
