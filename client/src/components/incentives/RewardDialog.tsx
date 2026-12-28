import { useState } from 'react';
import InfoTip from '../InfoTip';
import { InfoIcon } from '../icons';
import ShareLinkButton from '../ShareLinkButton';
import IncentiveDialog, { UnavailableChip } from './IncentiveDialog';
import QuantityStepper from './QuantityStepper';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { claimFieldsFor } from '../../lib/rewardClaimFields';
import { rewardTypeDefinition } from '../../lib/rewardTypeDefinitions';
import {
  rewardLineLabel,
  siblingQuantity,
  stepperMax,
  variantOptionsText,
} from '../../lib/rewardVariants';
import {
  CLAIM_ANSWER_MAX_CHARS,
  effectiveStock,
  sameVariant,
  sellableUnits,
  unitKey,
} from '@dono/shared';
import { fmt } from '../../utils/money';
import type { Reward } from '../../types';

export default function RewardDialog({
  reward: r,
  eventSlug,
  onClose,
}: {
  reward: Reward;
  eventSlug: string;
  onClose: () => void;
}) {
  const {
    selections,
    addSelection,
    removeSelection,
    incrementRewardQuantity,
    decrementRewardQuantity,
  } = useDraftPledge();
  const lines = selections.filter((i) => i.kind === 'REWARD' && i.target_id === r.id);
  const lineOf = (variantId: string | null) =>
    lines.find((i) => sameVariant(i.variant_id, variantId));

  // One sellable unit per variant row, or the base unit; the picker selects the
  // unit this dialog acts on (#67). It opens on the option already picked.
  const units = sellableUnits(r);
  const open = units.filter((u) => u.variant?.is_active !== false);
  const hasVariants = units.some((u) => u.variant);
  const [selectedId, setSelectedId] = useState<string | null>(
    (open.find((u) => lineOf(u.variant?.id ?? null)) ?? open[0])?.variant?.id ?? null,
  );
  const unit = open.find((u) => sameVariant(u.variant?.id, selectedId)) ?? open[0];
  const variant = unit?.variant ?? null;
  const variantId = variant?.id ?? null;
  const line = lineOf(variantId);
  const max = stepperMax(r, variant, siblingQuantity(selections, r.id, variantId));
  const unavailable = r.is_active === false || !unit;
  const left = effectiveStock(r, variant);
  const definition = rewardTypeDefinition(r.type);

  const fields = claimFieldsFor(r);
  /** Typed answers per unit; a picked reward's own answers show until then. */
  const [answers, setAnswers] = useState<Record<string, Record<string, string>>>({});
  const key = unitKey(r.id, variantId);
  const saved = line?.data as Record<string, string> | undefined;
  const answer: Record<string, string> = { ...saved, ...answers[key] };
  const blank = fields.find((f) => f.required && !(answer[f.key] ?? '').trim());
  const [submitted, setSubmitted] = useState(false);
  const change = (field: string, value: string) => {
    const next = { ...answer, [field]: value };
    setAnswers((prev) => ({ ...prev, [key]: next }));
    // A picked reward takes the new answer at once, but never loses a required one.
    if (line && !fields.some((f) => f.required && !(next[f.key] ?? '').trim()))
      addSelection({ ...line, data: next });
  };
  const add = () => {
    setSubmitted(true);
    // Never past the ceiling: stock, per-donation cap, per-account quota.
    if (blank || max < 1) return;
    addSelection({
      kind: 'REWARD',
      target_id: r.id,
      variant_id: variantId,
      amount_cents: r.cost_cents,
      label: rewardLineLabel(r, variant),
      data: answer,
    });
  };

  return (
    <IncentiveDialog category="reward" title={r.title} onClose={onClose}>
      <div className="flex max-sm:flex-col gap-4 sm:gap-6">
        {r.image_url && (
          <img
            src={r.image_url}
            alt={r.title}
            className="w-full h-40 sm:w-40 shrink-0 object-cover rounded-md"
          />
        )}
        <div className="flex-1 min-w-0">
          <p className="font-display text-3xl leading-none text-d-yellow">{fmt(r.cost_cents)}</p>
          {r.description && (
            <p className="font-body text-sm text-off-white/70 mt-2 whitespace-pre-line">
              {r.description}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 my-3 font-data text-sm">
            <TypeChip type={r.type} definition={definition} />
            {left !== Infinity && <span>{left} left</span>}
          </div>
          <ShareLinkButton
            path={`/donate/${eventSlug}?reward=${r.id}${
              variant ? `&variant=${encodeURIComponent(variant.options_key)}` : ''
            }`}
            label="Copy a link that starts a donation with this reward selected"
            text
          />
        </div>
      </div>
      {unavailable && (
        <div className="mt-4">
          <UnavailableChip />
        </div>
      )}
      {hasVariants && open.length > 0 && (
        <label className="block mt-5 font-data font-bold text-sm">
          Choose an option
          <select
            className="block w-full h-11 px-3 mt-1 font-normal text-sm"
            value={variantId ?? ''}
            onChange={(e) => {
              setSelectedId(e.target.value);
              setSubmitted(false);
            }}
          >
            {open.map(({ variant: v }) => (
              <option key={v!.id} value={v!.id}>
                {variantOptionsText(v!.options)}
                {lineOf(v!.id) ? ' ✓' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {!unavailable &&
        fields.map((f) => (
          <div className="mt-4 font-data text-sm" key={f.key}>
            <label htmlFor={`claim-${f.key}`} className="block font-bold mb-1">
              {f.label}
              {!f.required && ' (optional)'}
            </label>
            <textarea
              id={`claim-${f.key}`}
              rows={3}
              className="block w-full px-3 py-2"
              maxLength={CLAIM_ANSWER_MAX_CHARS}
              value={answer[f.key] ?? ''}
              // An answer is one line of text, as in the wallet's form.
              onChange={(e) => change(f.key, e.target.value.replace(/\n/g, ' '))}
            />
            <p className="text-right tabular-nums text-off-white/70">
              {(answer[f.key] ?? '').length}/{CLAIM_ANSWER_MAX_CHARS}
            </p>
            {blank === f && (submitted || line) && (
              <p role="alert" style={{ color: 'var(--danger-text)' }}>
                {f.label} is required.
              </p>
            )}
          </div>
        ))}
      {!unavailable && (
        <div className="mt-3">
          {!line ? (
            <button
              type="button"
              className="btrl-button btrl-button-outline w-full h-12"
              disabled={max < 1}
              onClick={add}
            >
              {max < 1 ? 'Sold out' : `Add ${fmt(r.cost_cents)}`}
            </button>
          ) : fields.length > 0 ? (
            <button
              type="button"
              className="btrl-button btrl-button-purple w-full h-12"
              onClick={() => removeSelection('REWARD', r.id, variantId)}
            >
              Remove
            </button>
          ) : (
            <div className="flex items-center justify-between h-12 font-data font-bold text-sm">
              <span className="text-d-yellow tabular-nums">✓ You: {fmt(line.amount_cents)}</span>
              <QuantityStepper
                title={r.title}
                quantity={line.quantity ?? 1}
                max={max}
                onDecrease={() => decrementRewardQuantity(r.id, variantId)}
                onIncrease={() => incrementRewardQuantity(r.id, variantId)}
              />
            </div>
          )}
        </div>
      )}
    </IncentiveDialog>
  );
}

/** The reward's type, with what it means in a tooltip (#78). */
function TypeChip({ type, definition }: { type: string; definition?: string | null }) {
  const chip = (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-sm capitalize"
      style={{ background: 'var(--info-tint-strong)' }}
    >
      {type.toLowerCase()}
      {definition && <InfoIcon className="h-3.5 w-3.5" />}
    </span>
  );
  return definition ? (
    <InfoTip text={definition} link={{ href: '/help#reward-types', label: 'More in Help' }}>
      {chip}
    </InfoTip>
  ) : (
    chip
  );
}
