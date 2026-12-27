import { useEffect, useMemo, useRef, useState } from 'react';
import Card from '../Card';
import Modal from '../Modal';
import ProgressBar from '../ProgressBar';
import StagedTotal from './StagedTotal';
import LoadingSpinner from '../LoadingSpinner';
import ShareLinkButton from '../ShareLinkButton';
import { useDraftPledge, type PollStaging } from '../../context/DraftPledgeContext';
import { CategoryHeading } from './CategorySwitcher';
import { CardTitle, foldCardClass, foldRowClass, useCardFold } from './FoldableCard';
import { sanitizeMoneyInput } from '../../utils/money';
import { MIN_SPEND_CENTS, MIN_SPEND_DOLLARS } from '../../config';
import {
  DEFAULT_MAX_ENTRY_CHARS,
  isPollOpen,
  planPledge,
  type PledgeSelection,
} from '@dono/shared';
import type { Poll, PollOption } from '../../types';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

/** Parsed staged cents, or null for empty/unstaged/below-minimum input. */
function stagedCents(raw: string): number | null {
  if (!raw.trim()) return null;
  const cents = Math.round(parseFloat(raw) * 100);
  return isNaN(cents) || cents < MIN_SPEND_CENTS ? null : cents;
}

function amountErrorFor(raw: string): string | null {
  return raw.trim() && stagedCents(raw) === null
    ? `Poll votes start at $${MIN_SPEND_DOLLARS.toFixed(2)}.`
    : null;
}

export default function PollList({
  onStagedChange,
  eventSlug,
  linkedPollId,
}: {
  onStagedChange?: (staged: boolean) => void;
  eventSlug: string;
  /** The poll a share link names (`?poll=`); its card opens unfolded. */
  linkedPollId?: string | null;
}) {
  const {
    polls,
    loading,
    selections: cart,
    addSelection: addToCart,
    removeSelection: removeFromCart,
    plan,
    draft,
    // Typed but unconfirmed amounts live on the provider, so step history
    // keeps them (#576 decision 11). Only "Confirm this poll" writes them to
    // the draft pledge (the cart).
    pollStaging: staging,
    setPollStaging: setStaging,
  } = useDraftPledge();

  const [writingIn, setWritingIn] = useState<Poll | null>(null);
  const [writeInEditing, setWriteInEditing] = useState(false);
  const [writeInLabel, setWriteInLabel] = useState('');
  const [writeInAmount, setWriteInAmount] = useState('');
  const [writeInError, setWriteInError] = useState('');
  const [flashPollId, setFlashPollId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    };
  }, []);

  const committedVote = (pollId: string, optionId: string) =>
    cart.find((i) => i.kind === 'POLL_VOTE' && i.target_id === optionId && i.poll_id === pollId);

  const committedWriteIn = (pollId: string) =>
    cart.find((i) => i.kind === 'POLL_CUSTOM' && i.poll_id === pollId);

  /** The poll's committed draft-cart rows: its option votes and its write-in (#518). */
  const committedItems = (pollId: string) =>
    cart.filter(
      (i) => i.poll_id === pollId && (i.kind === 'POLL_VOTE' || i.kind === 'POLL_CUSTOM'),
    );

  /**
   * Clear a poll in one action (#518). Staged edits drop back to the committed
   * state (they are local state only), then the poll's committed rows leave the
   * draft cart. The pledge is still a draft: nothing has been charged, so this
   * needs no confirm and no modal. The freed money becomes Unused pool money —
   * polls have no default, so it does not move to targets (see the helper text).
   */
  const resetPoll = (poll: Poll) => {
    // The cart edit is refused during a catalog refresh or a pending pledge
    // (DraftPledgeContext.edit). Keep the staged edits in that case, so the
    // card never says "cleared" while its rows are still there (#529).
    let cleared = true;
    for (const item of committedItems(poll.id)) {
      cleared = removeFromCart(item.kind, item.target_id) && cleared;
    }
    if (!cleared) return;
    if (staging[poll.id]) {
      setStaging((prev) => {
        const next = { ...prev };
        delete next[poll.id];
        return next;
      });
      if (writingIn?.id === poll.id) setWritingIn(null);
    }
    for (const item of committedItems(poll.id)) removeFromCart(item.kind, item.target_id);
  };

  /** The row's shown amount: the staged text, else the committed amount, else empty. */
  const displayAmount = (pollId: string, optionId: string) => {
    const raw = staging[pollId]?.amounts[optionId];
    if (raw !== undefined) return raw;
    const item = committedVote(pollId, optionId);
    return item ? (item.amount_cents / 100).toFixed(2) : '';
  };

  /** Staged (or, unstaged, committed) cents for a row; null when none/removal. */
  const effectiveCents = (pollId: string, optionId: string) => {
    const raw = staging[pollId]?.amounts[optionId];
    if (raw !== undefined) return stagedCents(raw);
    return committedVote(pollId, optionId)?.amount_cents ?? null;
  };

  /** Per-poll staging summary: any unsaved edit, and any invalid typed row. */
  const pollChanges = (poll: Poll) => {
    const s = staging[poll.id];
    if (!s) return { dirty: false, hasErrors: false };
    let dirty = false;
    let hasErrors = false;
    for (const [optionId, raw] of Object.entries(s.amounts)) {
      if (amountErrorFor(raw)) {
        hasErrors = true;
        dirty = true;
        continue;
      }
      const committedCents = committedVote(poll.id, optionId)?.amount_cents ?? null;
      if (stagedCents(raw) !== committedCents) dirty = true;
    }
    if (s.writeIn || s.writeInRemoval) dirty = true;
    return { dirty, hasErrors };
  };

  // Donation-impact preview (#52/#157): show what an option's bar would look
  // like once its staged-or-committed amount lands, against the projected
  // leader (see projectionFor). The preview models post-confirm reality, so it uses a
  // hypothetical plan built from the staged amounts; with nothing staged it is
  // exactly the live plan as before. Only entered amounts count: auto top-ups
  // are shown at review (PledgeReview), not here (#507).
  const previewPlan = useMemo(() => {
    const stagedPollIds = Object.entries(staging).filter(
      ([, s]) => Object.keys(s.amounts).length > 0 || s.writeIn || s.writeInRemoval,
    );
    if (!stagedPollIds.length || !draft) return plan;
    try {
      const rows: PledgeSelection[] = [];
      for (const item of cart) {
        const base: PledgeSelection = {
          kind: item.kind,
          target_id: item.target_id,
          poll_id: item.poll_id ?? null,
          amount_cents: item.amount_cents,
          insertion_order: item.insertion_order ?? rows.length,
          quantity: item.quantity,
          unit_price_cents: item.unit_price_cents ?? null,
          reward_type: item.reward_type ?? null,
          data: item.data,
        };
        const s = item.poll_id ? staging[item.poll_id] : undefined;
        if (item.kind === 'POLL_VOTE' && s && s.amounts[item.target_id] !== undefined) {
          const cents = stagedCents(s.amounts[item.target_id]!);
          if (cents !== null) rows.push({ ...base, amount_cents: cents });
          continue;
        }
        if (item.kind === 'POLL_CUSTOM' && s) {
          if (s.writeInRemoval) continue;
          if (s.writeIn) {
            const cents = stagedCents(s.writeIn.amount);
            if (cents !== null)
              rows.push({ ...base, amount_cents: cents, data: { label: s.writeIn.label } });
            continue;
          }
        }
        rows.push(base);
      }
      let order = rows.reduce((max, r) => Math.max(max, r.insertion_order), -1) + 1;
      for (const [pollId, s] of stagedPollIds) {
        for (const [optionId, raw] of Object.entries(s.amounts)) {
          if (rows.some((r) => r.kind === 'POLL_VOTE' && r.target_id === optionId)) continue;
          const cents = stagedCents(raw);
          if (cents === null) continue;
          rows.push({
            kind: 'POLL_VOTE',
            target_id: optionId,
            poll_id: pollId,
            amount_cents: cents,
            insertion_order: order++,
          });
        }
        if (s.writeIn && !rows.some((r) => r.kind === 'POLL_CUSTOM' && r.poll_id === pollId)) {
          const cents = stagedCents(s.writeIn.amount);
          if (cents !== null)
            rows.push({
              kind: 'POLL_CUSTOM',
              target_id: pollId,
              poll_id: pollId,
              amount_cents: cents,
              insertion_order: order++,
              data: { label: s.writeIn.label },
            });
        }
      }
      return planPledge({
        pledge_amount_cents: draft.amountCents,
        available_wallet_cents: null,
        selections: rows,
      });
    } catch {
      return plan;
    }
  }, [staging, cart, draft, plan]);

  /**
   * Bars fill relative to the leading option (#507). While the donor has
   * staged or committed votes, the leader is projected: each option's votes
   * plus the amount this donor entered for it (auto top-ups excluded; review
   * shows them). Every bar in the poll scales to that projected leader, so a
   * staged vote that overtakes the leader becomes the new 100% and the other
   * bars shrink to match. An
   * auto-approved write-in goes live with the donation, so it can lead too.
   */
  const projectionFor = (poll: Poll) => {
    const p = previewPlan;
    const allocation = (opt: PollOption) => {
      if (!p || effectiveCents(poll.id, opt.id) === null) return 0;
      const index = p.selections.findIndex(
        (i) => i.kind === 'POLL_VOTE' && i.target_id === opt.id && i.poll_id === poll.id,
      );
      return index < 0 ? 0 : p.selections[index]!.amount_cents;
    };
    const writeIn =
      !p || poll.auto_approve === false
        ? 0
        : p.selections.reduce(
            (sum, s) =>
              s.kind === 'POLL_CUSTOM' && s.poll_id === poll.id ? sum + s.amount_cents : sum,
            0,
          );
    const projected = new Map(poll.options.map((o) => [o.id, o.votes_cents + allocation(o)]));
    const leader = Math.max(0, writeIn, ...projected.values());
    return {
      leader,
      /** Projected total for an option with a pending allocation, else undefined. */
      projectedCents: (opt: PollOption) => {
        const cents = projected.get(opt.id) ?? opt.votes_cents;
        return cents > opt.votes_cents ? cents : undefined;
      },
      /** Preview percentage for an option with a pending allocation, else undefined. */
      previewPct: (opt: PollOption) => {
        const cents = projected.get(opt.id) ?? opt.votes_cents;
        return leader > 0 && cents > opt.votes_cents ? (cents / leader) * 100 : undefined;
      },
    };
  };

  const handleAmountChange = (poll: Poll, option: PollOption, value: string) => {
    // Staging is local state only: typing never touches the cart, so there is
    // no cart-sync debounce (the old addToCart-on-keystroke re-render problem
    // cannot happen). The poll card re-renders per keystroke, nothing else.
    const sanitized = sanitizeMoneyInput(value);
    setStaging((prev) => ({
      ...prev,
      [poll.id]: {
        ...(prev[poll.id] ?? { amounts: {} }),
        amounts: { ...(prev[poll.id]?.amounts ?? {}), [option.id]: sanitized },
      },
    }));
  };

  /**
   * One commit point per poll (#76): staged adds, edits and removals all land
   * in the draft pledge together, then staging is cleared.
   */
  const confirmPoll = (poll: Poll) => {
    const s = staging[poll.id];
    if (!s) return;
    const changes = pollChanges(poll);
    if (!changes.dirty || changes.hasErrors) return;
    for (const [optionId, raw] of Object.entries(s.amounts)) {
      const committed = committedVote(poll.id, optionId);
      const cents = stagedCents(raw);
      if (cents === null) {
        if (committed && !raw.trim()) removeFromCart('POLL_VOTE', optionId);
        continue;
      }
      if (committed?.amount_cents === cents) continue;
      const option = poll.options.find((o) => o.id === optionId);
      addToCart({
        kind: 'POLL_VOTE',
        target_id: optionId,
        poll_id: poll.id,
        variant_id: null,
        amount_cents: cents,
        label: option?.label,
      });
    }
    const writeIn = s.writeIn;
    if (writeIn) {
      const cents = stagedCents(writeIn.amount);
      if (cents !== null) {
        addToCart({
          kind: 'POLL_CUSTOM',
          target_id: poll.id,
          poll_id: poll.id,
          variant_id: null,
          amount_cents: cents,
          label: writeIn.label,
          data: { label: writeIn.label },
        });
      }
    } else if (s.writeInRemoval && committedWriteIn(poll.id)) {
      removeFromCart('POLL_CUSTOM', poll.id);
    }
    setStaging((prev) => {
      const next = { ...prev };
      delete next[poll.id];
      return next;
    });
    setFlashPollId(poll.id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashPollId((k) => (k === poll.id ? null : k)), 300);
  };

  const openWriteIn = (poll: Poll) => {
    setWritingIn(poll);
    setWriteInEditing(false);
    setWriteInLabel('');
    setWriteInAmount('');
    setWriteInError('');
  };

  // Re-hydrates the modal from the staged-or-committed write-in so an existing
  // entry can be edited instead of forcing remove-then-add (#44). The stage
  // action below only updates local staging; the commit is the per-poll confirm.
  const openWriteInEdit = (poll: Poll, entry: { label: string; cents: number }) => {
    setWritingIn(poll);
    setWriteInEditing(true);
    setWriteInLabel(entry.label);
    setWriteInAmount((entry.cents / 100).toFixed(2));
    setWriteInError('');
  };

  const stageWriteIn = () => {
    setWriteInError('');
    if (!writeInLabel.trim()) {
      setWriteInError('Please enter your option');
      return;
    }
    const maxEntryChars = writingIn!.max_entry_chars ?? DEFAULT_MAX_ENTRY_CHARS;
    if (writeInLabel.length > maxEntryChars) {
      setWriteInError(`Entry exceeds maximum of ${maxEntryChars} characters`);
      return;
    }
    const cents = Math.round(parseFloat(writeInAmount) * 100);
    if (isNaN(cents) || cents < MIN_SPEND_CENTS) {
      setWriteInError(`Poll votes start at $${MIN_SPEND_DOLLARS.toFixed(2)}.`);
      return;
    }
    setStaging((prev) => ({
      ...prev,
      [writingIn!.id]: {
        ...(prev[writingIn!.id] ?? { amounts: {} }),
        writeIn: { label: writeInLabel.trim(), amount: writeInAmount },
        writeInRemoval: false,
      },
    }));
    setWritingIn(null);
  };

  const stageWriteInRemoval = (poll: Poll) => {
    setStaging((prev) => {
      const s = prev[poll.id] ?? { amounts: {} };
      if (!committedWriteIn(poll.id)) {
        // Only a staged write-in exists: removing it just clears the staging.
        const next = { ...prev };
        const rest: PollStaging = { amounts: s.amounts };
        if (Object.keys(rest.amounts).length > 0 || rest.writeInRemoval) next[poll.id] = rest;
        else delete next[poll.id];
        return next;
      }
      return {
        ...prev,
        [poll.id]: { amounts: s.amounts, writeInRemoval: true },
      };
    });
    if (writingIn?.id === poll.id) setWritingIn(null);
  };

  // Report staged-edit presence upward (the flow warns before Review — #576
  // decision 10). The staged amounts themselves stay on the provider across
  // step changes; they clear on "Discard changes", "Reset poll" and sign-out.
  const anyStaged = polls.some((poll) => pollChanges(poll).dirty);
  useEffect(() => {
    onStagedChange?.(anyStaged);
  }, [anyStaged, onStagedChange]);

  // A long category folds its cards, the first one open (#576 decision 5).
  const foldFor = useCardFold('poll', polls, linkedPollId);

  return (
    // Full column height, so the sticky heading stays to the end of the page
    // beside a longer column.
    <div className="lg:h-full">
      <CategoryHeading category="poll" />
      {loading ? (
        <LoadingSpinner />
      ) : (
        <>
          {polls.map((poll) => {
            const s = staging[poll.id];
            const projection = projectionFor(poll);
            const changes = pollChanges(poll);
            const pollUnavailable = !isPollOpen({
              is_active: poll.is_active !== false,
              ends_at: poll.ends_at,
            });
            const committed = committedWriteIn(poll.id);
            const hasCommittedVotes = committedItems(poll.id).length > 0;
            const fold = foldFor(poll.id);
            const stagedWriteIn = s?.writeIn;
            const shownWriteIn = stagedWriteIn
              ? {
                  label: stagedWriteIn.label,
                  cents: Math.round(parseFloat(stagedWriteIn.amount) * 100),
                }
              : committed && !s?.writeInRemoval
                ? {
                    label:
                      committed.label ?? (committed.data as { label?: string } | null)?.label ?? '',
                    cents: committed.amount_cents,
                  }
                : null;
            return (
              <Card
                key={poll.id}
                id={`poll-${poll.id}`}
                className={`mb-4 ${foldCardClass(fold)} ${pollUnavailable ? 'opacity-50' : ''}`}
              >
                <div
                  className={`flex justify-between items-start gap-2 ${foldRowClass(fold)} ${fold && !fold.open ? '' : 'mb-1'}`}
                >
                  <CardTitle
                    title={poll.title}
                    picked={hasCommittedVotes}
                    fold={fold}
                    meta={`${poll.options.length} options`}
                  />
                  {(!fold || fold.open) && (
                    <ShareLinkButton
                      path={`/donate/${eventSlug}?poll=${poll.id}`}
                      label="Copy a link to this poll"
                    />
                  )}
                </div>
                {fold && !fold.open ? null : (
                  <>
                    {poll.description && (
                      <p className="font-body text-sm text-off-white/55 mb-3">{poll.description}</p>
                    )}
                    {pollUnavailable && (
                      <span
                        className="inline-block font-mono text-sm tracking-wider uppercase px-2 py-0.5 rounded-sm mb-3"
                        style={{ background: 'var(--danger-tint)', color: 'var(--danger-text)' }}
                      >
                        No longer available
                      </span>
                    )}
                    <div className="space-y-3">
                      <p className="font-data text-sm text-off-white/55">$1 = 1 vote</p>
                      {poll.options.map((opt) => {
                        const optionUnavailable = pollUnavailable || opt.status === 'REJECTED';
                        const raw = s?.amounts[opt.id];
                        const error = raw !== undefined ? amountErrorFor(raw) : null;
                        return (
                          <div key={opt.id} className="flex items-center gap-3">
                            {opt.image_url && (
                              <img
                                src={opt.image_url}
                                alt={opt.label}
                                loading="lazy"
                                className="h-16 w-16 shrink-0 object-cover rounded-sm"
                              />
                            )}
                            <div className="flex-1">
                              <div className="flex justify-between items-center mb-1">
                                <span className="font-data font-bold text-sm text-off-white">
                                  {opt.label}
                                </span>
                                <StagedTotal
                                  current={opt.votes_cents}
                                  projected={projection.projectedCents(opt)}
                                  className="font-data text-sm text-off-white/55"
                                />
                              </div>
                              <ProgressBar
                                value={opt.votes_cents}
                                max={projection.leader}
                                previewPct={projection.previewPct(opt)}
                                shadowedTrack
                              />
                            </div>
                            <div className="shrink-0">
                              <input
                                type="text"
                                inputMode="decimal"
                                placeholder="0.00"
                                aria-label={`Amount for ${opt.label}`}
                                className={`w-20 px-2 py-1 text-sm ${flashPollId === poll.id ? 'animate-add-flash' : ''}`}
                                value={displayAmount(poll.id, opt.id)}
                                onChange={(e) => handleAmountChange(poll, opt, e.target.value)}
                                disabled={optionUnavailable}
                              />
                              {error && (
                                <p
                                  className="font-mono text-sm mt-1 text-right"
                                  style={{ color: 'var(--danger-text)' }}
                                >
                                  {error}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {poll.allow_custom_entries && !pollUnavailable && (
                      <div className="mt-3 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
                        {shownWriteIn ? (
                          <div className="flex justify-between items-center text-sm">
                            <div>
                              <span className="font-data font-bold text-off-white">
                                Your option: "{shownWriteIn.label}"
                              </span>
                              <span className="font-data text-off-white/55 ml-2">
                                {fmt(shownWriteIn.cents)}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => openWriteInEdit(poll, shownWriteIn)}
                                className="btrl-button btrl-button-outline text-sm"
                              >
                                Edit
                              </button>
                              <button
                                onClick={() => stageWriteInRemoval(poll)}
                                className="btrl-button btrl-button-purple text-sm"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            onClick={() => openWriteIn(poll)}
                            className="btrl-button btrl-button-outline text-sm"
                          >
                            Add your own option
                          </button>
                        )}
                      </div>
                    )}

                    <div
                      className="mt-3 pt-3 flex flex-wrap items-stretch gap-2"
                      style={{ borderTop: '1px solid var(--border)' }}
                    >
                      {changes.dirty && (
                        <span
                          className="basis-full font-mono text-sm uppercase tracking-wider"
                          style={{ color: 'var(--accent-text)' }}
                        >
                          Unsaved changes
                        </span>
                      )}
                      {/* One control for both layers of poll selection (#518): "Discard
                  changes" drops staged edits, "Reset poll" also clears the
                  committed draft-cart rows, and with both it covers both — the
                  donor means "clear this poll", not two operations. */}
                      <button
                        type="button"
                        onClick={() => resetPoll(poll)}
                        disabled={!hasCommittedVotes && !changes.dirty}
                        aria-label={
                          changes.dirty && !hasCommittedVotes
                            ? `Discard changes in ${poll.title}`
                            : `Reset poll: ${poll.title}`
                        }
                        className="btrl-button btrl-button-outline text-sm px-3"
                      >
                        {changes.dirty && !hasCommittedVotes ? 'Discard changes' : 'Reset poll'}
                      </button>
                      <button
                        onClick={() => confirmPoll(poll)}
                        disabled={!changes.dirty || changes.hasErrors}
                        className="btrl-button btrl-button-outline flex-1 text-sm px-3"
                      >
                        {hasCommittedVotes && !changes.dirty
                          ? 'Votes confirmed'
                          : 'Confirm this poll'}
                      </button>
                    </div>
                  </>
                )}
              </Card>
            );
          })}
          {polls.length === 0 && (
            <p className="font-body text-sm text-off-white/55">No active polls.</p>
          )}
        </>
      )}

      {writingIn && (
        <Modal
          title={writeInEditing ? 'Edit your option' : 'Add your own option'}
          onClose={() => setWritingIn(null)}
        >
          <p className="font-body text-sm text-off-white/55 mb-3">
            Poll: <strong className="text-off-white">{writingIn.title}</strong>
          </p>
          <p className="font-body text-sm text-off-white/55 mb-3">
            This option counts toward your polls and is submitted with your donation.{' '}
            {writingIn.auto_approve === false
              ? 'A moderator reviews new options before they go live; if rejected, the amount becomes credit for other polls.'
              : 'It goes live immediately once your donation completes (subject to moderator review afterward).'}
          </p>
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">
              Your option
            </label>
            <input
              className="w-full px-3 py-2 text-sm"
              value={writeInLabel}
              onChange={(e) => setWriteInLabel(e.target.value)}
              maxLength={writingIn.max_entry_chars ?? DEFAULT_MAX_ENTRY_CHARS}
            />
            <p className="font-mono text-sm text-off-white/55 mt-1">
              {writeInLabel.length}/{writingIn.max_entry_chars ?? DEFAULT_MAX_ENTRY_CHARS}{' '}
              characters
            </p>
          </div>
          <div className="mb-3">
            <label className="block font-data font-bold text-sm mb-1 text-off-white">
              Amount ($1 minimum)
            </label>
            <input
              type="text"
              inputMode="decimal"
              placeholder="0.00"
              className="w-full px-3 py-2 text-sm"
              value={writeInAmount}
              onChange={(e) => setWriteInAmount(sanitizeMoneyInput(e.target.value))}
              onKeyDown={(e) => e.key === 'Enter' && stageWriteIn()}
            />
          </div>
          {writeInError && (
            <p className="text-sm mb-2" style={{ color: 'var(--danger-text)' }}>
              {writeInError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button onClick={() => setWritingIn(null)} className="btrl-button btrl-button-outline">
              Cancel
            </button>
            <button onClick={stageWriteIn} className="btrl-button">
              {writeInEditing ? 'Save changes' : 'Add write-in'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
