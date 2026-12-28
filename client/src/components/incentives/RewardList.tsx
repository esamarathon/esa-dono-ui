import { useState } from 'react';
import LoadingSpinner from '../LoadingSpinner';
import { GiftIcon } from '../icons';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { CategoryHeading, ClearControl } from './CategorySwitcher';
import IncentiveRow, { YouLine } from './IncentiveRow';
import QuantityStepper from './QuantityStepper';
import { claimFieldsFor } from '../../lib/rewardClaimFields';
import { rewardLineLabel, siblingQuantity, stepperMax } from '../../lib/rewardVariants';
import { effectiveStock, sellableUnits } from '@dono/shared';
import { fmt } from '../../utils/money';

const ACTION = 'btrl-button w-[92px] h-11 px-1 text-sm';

export default function RewardList({ onOpen }: { onOpen: (id: string) => void }) {
  const {
    rewards,
    loading,
    selections,
    addSelection,
    removeSelection,
    incrementRewardQuantity,
    decrementRewardQuantity,
  } = useDraftPledge();
  // Draft pledge lines are keyed by (reward, variant): distinct variants are
  // distinct lines and quantities never merge across them (#67).
  const picks = selections.filter((i) => i.kind === 'REWARD');

  /** Clear every reward pick in one action (#518). The pledge is still a draft. */
  const clearRewards = () => {
    for (const item of picks) removeSelection('REWARD', item.target_id, item.variant_id);
  };

  return (
    // Full column height, so the sticky heading stays to the end of the page
    // beside a longer column.
    <div className="lg:h-full">
      {/* The heading button shows only when there is something to clear (#576 d). */}
      <CategoryHeading
        category="reward"
        actions={
          picks.length > 0 ? (
            <ClearControl onClick={clearRewards}>Clear rewards</ClearControl>
          ) : undefined
        }
      />
      {loading ? (
        <LoadingSpinner />
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {rewards.map((r) => {
            const lines = picks.filter((i) => i.target_id === r.id);
            const units = sellableUnits(r);
            const open = units.filter((u) => u.variant?.is_active !== false);
            const unavailable = r.is_active === false || open.length === 0;
            const soldOut = open.every(
              (u) =>
                stepperMax(r, u.variant, siblingQuantity(selections, r.id, u.variant?.id)) <= 0,
            );
            const left = effectiveStock(r, null);
            // An option or a question is answered in the dialog.
            const asks = units.some((u) => u.variant) || claimFieldsFor(r).length > 0;
            return (
              <IncentiveRow
                key={r.id}
                title={r.title}
                picked={lines.length > 0}
                muted={unavailable || (soldOut && lines.length === 0)}
                thumbnail={<RewardThumbnail key={r.image_url} src={r.image_url} />}
                onOpen={() => onOpen(r.id)}
                aside={
                  lines.length > 0 ? (
                    asks ? (
                      <button
                        type="button"
                        aria-label={`Edit ${r.title}`}
                        className={`${ACTION} btrl-button-outline`}
                        onClick={() => onOpen(r.id)}
                      >
                        Edit
                      </button>
                    ) : (
                      <QuantityStepper
                        title={r.title}
                        quantity={lines[0]!.quantity ?? 1}
                        max={stepperMax(r, null)}
                        onDecrease={() => decrementRewardQuantity(r.id, null)}
                        onIncrease={() => incrementRewardQuantity(r.id, null)}
                      />
                    )
                  ) : unavailable || soldOut ? (
                    <span className="block w-[92px] text-center font-data text-sm">
                      {unavailable ? 'Unavailable' : 'Sold out'}
                    </span>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Add ${r.title}`}
                      className={`${ACTION} btrl-button-outline`}
                      onClick={() =>
                        asks
                          ? onOpen(r.id)
                          : addSelection({
                              kind: 'REWARD',
                              target_id: r.id,
                              variant_id: null,
                              amount_cents: r.cost_cents,
                              label: rewardLineLabel(r, null),
                              data: {},
                            })
                      }
                    >
                      Add
                    </button>
                  )
                }
              >
                {lines.length > 0 ? (
                  <YouLine amount={fmt(lines.reduce((sum, i) => sum + i.amount_cents, 0))} />
                ) : (
                  <p className="truncate font-data text-sm tabular-nums text-off-white/70">
                    {fmt(r.cost_cents)}
                    {left !== Infinity && left > 0 ? ` · ${left} left` : ''}
                  </p>
                )}
              </IncentiveRow>
            );
          })}
          {rewards.length === 0 && (
            <p className="font-body text-sm text-off-white/55">No rewards available.</p>
          )}
        </div>
      )}
    </div>
  );
}

/** A row's picture, beside the title that names it. A reward without a picture,
 *  or with one that does not load, gets a neutral gift instead, so all titles
 *  line up. */
function RewardThumbnail({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed)
    return (
      <img
        src={src}
        alt=""
        width={40}
        height={40}
        loading="lazy"
        onError={() => setFailed(true)}
        className="w-10 h-10 shrink-0 object-cover rounded"
      />
    );
  return (
    <span
      aria-hidden="true"
      data-testid="reward-placeholder"
      className="w-10 h-10 shrink-0 flex items-center justify-center rounded"
      style={{ background: 'rgb(var(--text-rgb) / 0.08)', color: 'var(--link)' }}
    >
      <GiftIcon strokeWidth={1.7} className="w-6 h-6" />
    </span>
  );
}
