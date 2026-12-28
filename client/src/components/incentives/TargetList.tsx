import ProgressBar from '../ProgressBar';
import LoadingSpinner from '../LoadingSpinner';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { CategoryHeading, ClearControl, useCategoryUsage } from './CategorySwitcher';
import IncentiveRow, { YouLine } from './IncentiveRow';
import { targetAddCents } from '../../lib/targetAdd';
import { fmt } from '../../utils/money';

export default function TargetList({ onOpen }: { onOpen: (id: string) => void }) {
  const { targets, loading, selections, addSelection, removeSelection } = useDraftPledge();
  const { used, amount } = useCategoryUsage('target');
  const picks = selections.filter((i) => i.kind === 'TARGET');

  /** Clear every target pick in one action (#518). The pledge is still a draft. */
  const clearTargets = () => {
    for (const item of picks) removeSelection('TARGET', item.target_id);
  };

  return (
    // Full column height, so the sticky heading stays to the end of the page
    // beside a longer column.
    <div className="lg:h-full">
      {/* The heading button shows only when there is something to clear (#576 d). */}
      <CategoryHeading
        category="target"
        actions={
          picks.length > 0 ? (
            <ClearControl onClick={clearTargets}>Clear targets</ClearControl>
          ) : undefined
        }
      />
      {loading ? (
        <LoadingSpinner />
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {targets.map((g) => {
            const pick = picks.find((i) => i.target_id === g.id);
            const closed = g.is_active === false;
            const add = targetAddCents(g, amount - used);
            return (
              <IncentiveRow
                key={g.id}
                title={g.title}
                picked={!!pick}
                muted={closed || g.is_complete}
                chevron="top"
                onOpen={() => onOpen(g.id)}
              >
                <div className="flex items-end gap-4 mt-1">
                  <div className="flex-1 min-w-0">
                    <ProgressBar
                      slim
                      value={g.current_cents}
                      max={g.target_cents}
                      previewPct={
                        pick && ((g.current_cents + pick.amount_cents) / g.target_cents) * 100
                      }
                    />
                    <div className="flex justify-between gap-2 mt-1">
                      {/* In a narrow row "You" takes the place of the figures:
                          both do not fit, and the row keeps its height. */}
                      <span
                        className={`truncate font-data text-sm tabular-nums text-off-white/70 ${
                          pick ? 'max-sm:hidden lg:max-xl:hidden' : ''
                        }`}
                      >
                        {fmt(g.current_cents)} of {fmt(g.target_cents)}
                      </span>
                      {pick && <YouLine className="shrink-0" amount={fmt(pick.amount_cents)} />}
                    </div>
                  </div>
                  <div className="relative z-[1] shrink-0 w-[100px]">
                    {closed || g.is_complete ? (
                      <span className="block h-11 leading-[44px] text-center font-data text-sm">
                        {closed ? 'Closed' : 'Complete'}
                      </span>
                    ) : pick ? (
                      <button
                        type="button"
                        aria-label={`Remove ${g.title}`}
                        className="btrl-button btrl-button-purple w-full h-11 px-1 text-sm"
                        onClick={() => removeSelection('TARGET', g.id)}
                      >
                        Remove
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Add ${add === null ? '' : `${fmt(add)} `}to ${g.title}`}
                        disabled={add === null}
                        className="btrl-button btrl-button-outline w-full h-11 px-1 text-sm whitespace-nowrap"
                        onClick={() =>
                          add !== null &&
                          addSelection({
                            kind: 'TARGET',
                            target_id: g.id,
                            variant_id: null,
                            amount_cents: add,
                            label: g.title,
                          })
                        }
                      >
                        Add{add === null ? '' : ` ${fmt(add)}`}
                      </button>
                    )}
                  </div>
                </div>
              </IncentiveRow>
            );
          })}
          {targets.length === 0 && (
            <p className="font-body text-sm text-off-white/55">No active targets.</p>
          )}
        </div>
      )}
    </div>
  );
}
