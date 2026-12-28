import { useState } from 'react';
import ProgressBar from '../ProgressBar';
import ShareLinkButton from '../ShareLinkButton';
import StagedTotal from './StagedTotal';
import AmountInput from './AmountInput';
import IncentiveDialog, { UnavailableChip } from './IncentiveDialog';
import { useCategoryUsage } from './CategorySwitcher';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { targetAddCents } from '../../lib/targetAdd';
import { MIN_SPEND_DOLLARS } from '../../config';
import { fmt } from '../../utils/money';
import type { Target } from '../../types';

export default function TargetDialog({
  target: g,
  eventSlug,
  onClose,
}: {
  target: Target;
  eventSlug: string;
  onClose: () => void;
}) {
  const { selections, addSelection, removeSelection } = useDraftPledge();
  const { used, amount } = useCategoryUsage('target');
  /** Add and Remove set the amount themselves: whatever was typed goes. */
  const [resets, setResets] = useState(0);
  const pick = selections.find((i) => i.kind === 'TARGET' && i.target_id === g.id);
  const closed = g.is_active === false;
  const add = targetAddCents(g, amount - used);
  // Donation-impact preview (#52, #507): only the amount the donor entered; the
  // automatic top-up shows at review.
  const projected = pick && g.current_cents + pick.amount_cents;
  const save = (cents: number | null) => {
    if (cents === null) return !pick || removeSelection('TARGET', g.id);
    return addSelection({
      kind: 'TARGET',
      target_id: g.id,
      variant_id: null,
      amount_cents: cents,
      label: g.title,
    });
  };

  return (
    <IncentiveDialog category="target" title={g.title} onClose={onClose}>
      {g.description && (
        <p className="font-body text-sm text-off-white/70 mb-1 whitespace-pre-line">
          {g.description}
        </p>
      )}
      {closed && <UnavailableChip />}
      {!closed && !g.is_complete && (
        <ShareLinkButton
          path={`/donate/${eventSlug}?target=${g.id}`}
          label="Copy a link that starts a donation with this target selected"
          text
        />
      )}
      <ProgressBar
        className="mt-3"
        slim
        value={g.current_cents}
        max={g.target_cents}
        previewPct={projected && (projected / g.target_cents) * 100}
      />
      <div className="flex justify-between gap-3 font-data text-sm mt-1">
        <span className="text-d-yellow">
          <StagedTotal current={g.current_cents} projected={projected} /> raised
        </span>
        <span className="text-static-value">Target: {fmt(g.target_cents)}</span>
      </div>
      {!closed && !g.is_complete && (
        <div className="mt-4">
          <p className="font-data font-bold text-sm mb-1">Your amount</p>
          <div className="flex items-start gap-3">
            <AmountInput
              key={resets}
              className="flex-1 min-w-0"
              label={`Amount for ${g.title}`}
              cents={pick?.amount_cents ?? null}
              minimumError={`Target contributions start at $${MIN_SPEND_DOLLARS.toFixed(2)}.`}
              onSave={save}
            />
            <button
              type="button"
              disabled={!pick && add === null}
              className={`btrl-button h-11 min-w-[96px] px-3 text-sm whitespace-nowrap ${
                pick ? 'btrl-button-purple' : 'btrl-button-outline'
              }`}
              onClick={() => {
                save(pick ? null : add);
                setResets((n) => n + 1);
              }}
            >
              {pick ? 'Remove' : `Add${add === null ? '' : ` ${fmt(add)}`}`}
            </button>
          </div>
          <p className="font-data text-xs text-off-white/70 mt-1">
            Saves as you type. ${MIN_SPEND_DOLLARS.toFixed(2)} minimum.
          </p>
        </div>
      )}
      {g.is_complete && <p className="font-data text-sm mt-3">This target is complete.</p>}
    </IncentiveDialog>
  );
}
