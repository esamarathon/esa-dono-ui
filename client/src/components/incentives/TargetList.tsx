import { useEffect, useRef, useState } from 'react';
import Card from '../Card';
import ProgressBar from '../ProgressBar';
import StagedTotal from './StagedTotal';
import AddRemoveButton from '../AddRemoveButton';
import LoadingSpinner from '../LoadingSpinner';
import ShareLinkButton from '../ShareLinkButton';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { CategoryHeading } from './CategorySwitcher';
import { CardTitle, useCardFold } from './FoldableCard';
import { sanitizeMoneyInput } from '../../utils/money';
import { CART_SYNC_DEBOUNCE_MS, MIN_SPEND_CENTS, MIN_SPEND_DOLLARS } from '../../config';
import type { Target } from '../../types';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

// Mirrors PollList's amountErrorFor: shown only for non-empty input that is
// not a valid amount at or above the minimum.
function amountErrorFor(raw: string): string | null {
  if (!raw.trim()) return null;
  const cents = Math.round(parseFloat(raw) * 100);
  return isNaN(cents) || cents < MIN_SPEND_CENTS
    ? `Target contributions start at $${MIN_SPEND_DOLLARS.toFixed(2)}.`
    : null;
}

export default function TargetList({ eventSlug }: { eventSlug: string }) {
  const {
    targets: targets,
    loading,
    selections: cart,
    addSelection: addToCart,
    removeSelection: removeFromCart,
  } = useDraftPledge();
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounce syncing an edited amount to an already-in-cart target — see the
  // matching pattern in PollList for why.
  const cartSyncTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    const timers = cartSyncTimers.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
      if (flashTimer.current) clearTimeout(flashTimer.current);
    };
  }, []);

  const getAmount = (targetId: string) => {
    const selected = cart.find((i) => i.kind === 'TARGET' && i.target_id === targetId);
    return amounts[targetId] ?? (selected ? (selected.amount_cents / 100).toFixed(2) : '');
  };

  const inCart = (id: string) => cart.some((i) => i.kind === 'TARGET' && i.target_id === id);

  // Donation-impact preview (#52): a target's amount is fixed, so a pending
  // cart amount only grows the numerator. It is the amount the donor entered;
  // the auto top-up is shown at review (PledgeReview), not here (#507).
  const projectedCentsFor = (target: Target) => {
    const item = cart.find((i) => i.kind === 'TARGET' && i.target_id === target.id);
    return item ? target.current_cents + item.amount_cents : undefined;
  };
  const previewPctFor = (target: Target) => {
    const projected = projectedCentsFor(target);
    return projected === undefined ? undefined : (projected / target.target_cents) * 100;
  };

  const handleAdd = (target: Target) => {
    const cents = Math.round(parseFloat(amounts[target.id] ?? '') * 100);
    if (isNaN(cents) || cents < MIN_SPEND_CENTS) return;
    addToCart({
      kind: 'TARGET',
      target_id: target.id,
      variant_id: null,
      amount_cents: cents,
      label: target.title,
    });
    setFlashId(target.id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId((id) => (id === target.id ? null : id)), 300);
  };

  const syncCartAmount = (target: Target, value: string) => {
    const cents = Math.round(parseFloat(value) * 100);
    if (!isNaN(cents) && cents >= MIN_SPEND_CENTS) {
      addToCart({
        kind: 'TARGET',
        target_id: target.id,
        variant_id: null,
        amount_cents: cents,
        label: target.title,
      });
    }
  };

  const handleAmountChange = (target: Target, value: string) => {
    const sanitized = sanitizeMoneyInput(value);
    setAmounts((a) => ({ ...a, [target.id]: sanitized }));

    if (!inCart(target.id)) return;

    if (cartSyncTimers.current[target.id]) {
      clearTimeout(cartSyncTimers.current[target.id]);
    }
    cartSyncTimers.current[target.id] = setTimeout(() => {
      delete cartSyncTimers.current[target.id];
      syncCartAmount(target, sanitized);
    }, CART_SYNC_DEBOUNCE_MS);
  };

  const handleAmountBlur = (target: Target) => {
    if (cartSyncTimers.current[target.id]) {
      clearTimeout(cartSyncTimers.current[target.id]);
      delete cartSyncTimers.current[target.id];
      if (inCart(target.id)) {
        syncCartAmount(target, amounts[target.id] ?? '');
      }
    }
    // An emptied in-cart row shows its cart amount again: the cart still holds
    // it, and a blank field would read as nothing pledged.
    if (inCart(target.id) && amounts[target.id]?.trim() === '') {
      setAmounts((a) => {
        const next = { ...a };
        delete next[target.id];
        return next;
      });
    }
  };

  /**
   * Clear every target pick in one action (#518 parity): the committed rows and
   * the typed amounts go, and pending debounced syncs are cancelled so a
   * removed row cannot come back. The pledge is still a draft. As with the poll
   * reset, the local state only clears when the cart accepted every removal
   * (#529).
   */
  const clearTargets = () => {
    let cleared = true;
    for (const item of cart.filter((i) => i.kind === 'TARGET')) {
      cleared = removeFromCart('TARGET', item.target_id) && cleared;
    }
    if (!cleared) return;
    for (const timer of Object.values(cartSyncTimers.current)) clearTimeout(timer);
    cartSyncTimers.current = {};
    setAmounts({});
  };

  // A long category folds its cards, the first one open (#576 decision 5).
  const foldFor = useCardFold(targets);

  return (
    <div>
      {/* The heading button shows only when there is something to clear (#576 d). */}
      <CategoryHeading
        category="target"
        actions={
          cart.some((i) => i.kind === 'TARGET') || Object.keys(amounts).length > 0 ? (
            <button
              type="button"
              onClick={clearTargets}
              className="btrl-button btrl-button-outline text-sm"
            >
              Clear targets
            </button>
          ) : undefined
        }
      />
      {loading ? (
        <LoadingSpinner />
      ) : (
        <>
          {targets.map((g) => {
            const unavailable = g.is_active === false;
            const raw = amounts[g.id] ?? '';
            const error = amountErrorFor(raw);
            const fold = foldFor(g.id);
            return (
              <Card
                key={g.id}
                className={`mb-4 ${g.is_complete || unavailable ? 'opacity-50' : ''}`}
              >
                <div className="flex justify-between items-start mb-2">
                  <div className="min-w-0 flex-1">
                    <CardTitle
                      title={g.title}
                      picked={inCart(g.id)}
                      fold={fold}
                      meta={`${fmt(g.current_cents)} of ${fmt(g.target_cents)}`}
                    />
                    {(!fold || fold.open) && (
                      <>
                        {g.description && (
                          <p className="font-body text-sm text-off-white/55">{g.description}</p>
                        )}
                        {unavailable && (
                          <span
                            className="inline-block font-mono text-sm tracking-wider uppercase px-2 py-0.5 rounded-sm mt-2"
                            style={{
                              background: 'var(--danger-tint)',
                              color: 'var(--danger-text)',
                            }}
                          >
                            No longer available
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  {(!fold || fold.open) && !g.is_complete && !unavailable && (
                    <div className="flex items-center gap-2 shrink-0 ml-4">
                      <div className="shrink-0">
                        <input
                          type="number"
                          step="0.01"
                          min={MIN_SPEND_DOLLARS}
                          placeholder="0.00"
                          className="w-20 px-2 py-1 text-sm"
                          value={getAmount(g.id)}
                          onChange={(e) => handleAmountChange(g, e.target.value)}
                          onBlur={() => handleAmountBlur(g)}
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
                      <AddRemoveButton
                        added={inCart(g.id)}
                        onAdd={() => handleAdd(g)}
                        onRemove={() => removeFromCart('TARGET', g.id)}
                        flash={flashId === g.id}
                      />
                      <ShareLinkButton
                        path={`/donate/${eventSlug}?target=${g.id}`}
                        label="Copy a link that starts a donation with this target selected"
                      />
                    </div>
                  )}
                </div>
                {fold && !fold.open ? null : (
                  <>
                    <ProgressBar
                      value={g.current_cents}
                      max={g.target_cents}
                      previewPct={previewPctFor(g)}
                    />
                    <div className="flex justify-between font-data text-sm text-off-white/55 mt-1">
                      {projectedCentsFor(g) === undefined ? (
                        <span className="text-d-yellow">{fmt(g.current_cents)} raised</span>
                      ) : (
                        <span className="text-d-yellow">
                          <StagedTotal current={g.current_cents} projected={projectedCentsFor(g)} />{' '}
                          raised
                        </span>
                      )}
                      <span className="text-static-value">Target: {fmt(g.target_cents)}</span>
                    </div>
                  </>
                )}
              </Card>
            );
          })}
          {targets.length === 0 && (
            <p className="font-body text-sm text-off-white/55">No active targets.</p>
          )}
        </>
      )}
    </div>
  );
}
