import { useEffect, useRef, useState } from 'react';
import ProgressBar from '../ProgressBar';
import ShareLinkButton from '../ShareLinkButton';
import InfoTip from '../InfoTip';
import StagedTotal from './StagedTotal';
import AmountInput from './AmountInput';
import IncentiveDialog, { UnavailableChip } from './IncentiveDialog';
import { ClearControl } from './CategorySwitcher';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { MIN_SPEND_DOLLARS } from '../../config';
import { DEFAULT_MAX_ENTRY_CHARS, isPollOpen } from '@dono/shared';
import type { DraftSelection, Poll } from '../../types';

const MINIMUM_ERROR = `Poll votes start at $${MIN_SPEND_DOLLARS.toFixed(2)}.`;

export default function PollDialog({
  poll,
  eventSlug,
  onClose,
}: {
  poll: Poll;
  eventSlug: string;
  onClose: () => void;
}) {
  const { selections, addSelection, removeSelection } = useDraftPledge();
  /** "Remove my votes" empties the fields too, whatever was typed. */
  const [resets, setResets] = useState(0);
  const picks = selections.filter(
    (i) => i.poll_id === poll.id && (i.kind === 'POLL_VOTE' || i.kind === 'POLL_CUSTOM'),
  );
  const voteOf = (optionId: string) =>
    picks.find((i) => i.kind === 'POLL_VOTE' && i.target_id === optionId);
  const writeIn = picks.find((i) => i.kind === 'POLL_CUSTOM');
  const open = isPollOpen({ is_active: poll.is_active !== false, ends_at: poll.ends_at });

  /**
   * Donation-impact preview (#52, #507): each option's votes plus the amount
   * this donor entered (automatic top-ups show at review). Every bar scales to
   * the projected leader, so a vote that overtakes it becomes the new 100%. The
   * donor's own option can lead too, also when a moderator still has to approve it.
   */
  const projected = poll.options.map((o) => o.votes_cents + (voteOf(o.id)?.amount_cents ?? 0));
  const leader = Math.max(0, writeIn?.amount_cents ?? 0, ...projected);

  const removeVotes = () => {
    let removed = true;
    for (const i of picks) removed = removeSelection(i.kind, i.target_id) && removed;
    // Refused while the catalog refreshes: the fields keep what is still picked (#529).
    if (removed) setResets((n) => n + 1);
  };

  return (
    <IncentiveDialog category="poll" title={poll.title} onClose={onClose}>
      {poll.description && (
        <p className="font-body text-sm text-off-white/70 mb-1 whitespace-pre-line">
          {poll.description}
        </p>
      )}
      {!open && <UnavailableChip />}
      <div className="flex items-center justify-between gap-3 mb-3">
        <ShareLinkButton
          path={`/donate/${eventSlug}?poll=${poll.id}`}
          label="Copy a link to this poll"
          text
        />
        <span className="font-data text-sm text-off-white/70">$1 = 1 vote</span>
      </div>
      <ul className="space-y-4">
        {poll.options.map((opt, index) => {
          const vote = voteOf(opt.id);
          const total = projected[index]!;
          return (
            <li key={opt.id} className="flex items-start gap-3">
              {opt.image_url && (
                <img
                  src={opt.image_url}
                  alt={opt.label}
                  loading="lazy"
                  className="h-12 w-12 shrink-0 object-cover rounded-sm"
                />
              )}
              <div className="flex-1 min-w-0">
                <div className="flex justify-between items-baseline gap-2 mb-1 font-data text-sm">
                  <span className="font-bold min-w-0 break-words">{opt.label}</span>
                  <StagedTotal
                    current={opt.votes_cents}
                    projected={vote && total}
                    className="shrink-0 text-off-white/70"
                  />
                </div>
                <ProgressBar
                  slim
                  shadowedTrack
                  value={opt.votes_cents}
                  max={leader}
                  previewPct={vote && leader > 0 ? (total / leader) * 100 : undefined}
                />
              </div>
              <AmountInput
                key={resets}
                className="w-[88px] shrink-0"
                label={`Amount for ${opt.label}`}
                cents={vote?.amount_cents ?? null}
                minimumError={MINIMUM_ERROR}
                disabled={!open || opt.status === 'REJECTED'}
                onSave={(cents) =>
                  cents === null
                    ? !vote || removeSelection('POLL_VOTE', opt.id)
                    : addSelection({
                        kind: 'POLL_VOTE',
                        target_id: opt.id,
                        poll_id: poll.id,
                        variant_id: null,
                        amount_cents: cents,
                        label: opt.label,
                      })
                }
              />
            </li>
          );
        })}
      </ul>
      {poll.allow_custom_entries && open && <OwnOption key={resets} poll={poll} saved={writeIn} />}
      <div className="flex flex-wrap items-center justify-between gap-x-3 mt-5 min-h-6 font-data text-sm">
        {picks.length > 0 && <ClearControl onClick={removeVotes}>Remove my votes</ClearControl>}
        {open && <span className="ml-auto text-off-white/70">Amounts save as you type.</span>}
      </div>
    </IncentiveDialog>
  );
}

/** The donor's own option: it is part of the donation once it has both a name
 *  and an amount, and says which one is missing until then. */
function OwnOption({ poll, saved }: { poll: Poll; saved?: DraftSelection }) {
  const { addSelection, removeSelection, busy } = useDraftPledge();
  const max = poll.max_entry_chars ?? DEFAULT_MAX_ENTRY_CHARS;
  const [label, setLabel] = useState(
    saved?.label ?? (saved?.data as { label?: string } | undefined)?.label ?? '',
  );
  const [cents, setCents] = useState(saved?.amount_cents ?? null);
  const unsaved = useRef(false);
  const save = (nextLabel: string, nextCents: number | null) => {
    const name = nextLabel.trim();
    const done =
      name && nextCents !== null
        ? addSelection({
            kind: 'POLL_CUSTOM',
            target_id: poll.id,
            poll_id: poll.id,
            variant_id: null,
            amount_cents: nextCents,
            label: name,
            data: { label: name },
          })
        : !saved || removeSelection('POLL_CUSTOM', poll.id);
    unsaved.current = !done;
  };
  // As in AmountInput: a catalog refresh refuses edits for a moment (#403).
  useEffect(() => {
    if (!busy && unsaved.current) save(label, cents);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);
  const missing =
    label.trim() && cents === null
      ? `Add an amount of $${MIN_SPEND_DOLLARS.toFixed(2)} or more to include your option.`
      : !label.trim() && cents !== null
        ? 'Name your option to include it.'
        : null;
  return (
    <div className="mt-5 pt-3 border-t" style={{ borderColor: 'var(--border-strong)' }}>
      <div className="flex justify-between items-baseline font-data text-sm mb-1">
        <span className="flex items-center gap-1.5">
          <label htmlFor="own-option" className="font-bold">
            Your own option
          </label>
          <InfoTip
            // Above it are the other options; with fewer than two, the dialog cuts it.
            below={poll.options.length < 2}
            text={
              poll.auto_approve === false
                ? 'A moderator reviews new options before they go live. If yours is rejected, the amount becomes credit for other polls.'
                : 'It goes live as soon as your donation completes. A moderator may review it afterward.'
            }
          />
        </span>
        <span className="tabular-nums text-off-white/70 pr-[100px]">
          {label.length}/{max}
        </span>
      </div>
      <div className="flex items-start gap-3">
        <input
          id="own-option"
          type="text"
          className="flex-1 min-w-0 h-11 px-3 font-data text-sm"
          maxLength={max}
          value={label}
          onChange={(e) => {
            setLabel(e.target.value);
            save(e.target.value, cents);
          }}
        />
        <AmountInput
          className="w-[88px] shrink-0"
          label="Amount for your own option"
          cents={cents}
          minimumError={MINIMUM_ERROR}
          onSave={(next) => {
            setCents(next);
            save(label, next);
            // A refused change is kept here, not in the field.
            return true;
          }}
        />
      </div>
      {missing && (
        <p role="status" className="font-data text-sm mt-1" style={{ color: 'var(--warn-text)' }}>
          {missing}
        </p>
      )}
    </div>
  );
}
