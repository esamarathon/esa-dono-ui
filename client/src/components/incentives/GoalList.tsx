import { useEffect, useRef, useState } from 'react';
import Card from '../Card';
import ProgressBar from '../ProgressBar';
import StagedTotal from './StagedTotal';
import AddRemoveButton from '../AddRemoveButton';
import LoadingSpinner from '../LoadingSpinner';
import ShareLinkButton from '../ShareLinkButton';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { sanitizeMoneyInput } from '../../utils/money';
import {
  CART_SYNC_DEBOUNCE_MS,
  DEFAULT_GOAL_AMOUNT,
  MIN_SPEND_CENTS,
  MIN_SPEND_DOLLARS,
} from '../../config';
import type { Goal } from '../../types';

function fmt(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

export default function GoalList({ eventSlug }: { eventSlug: string }) {
  const {
    goals,
    loading,
    selections: cart,
    addSelection: addToCart,
    removeSelection: removeFromCart,
    plan,
  } = useDraftPledge();
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounce syncing an edited amount to an already-in-cart goal — see the
  // matching pattern in PollList for why.
  const cartSyncTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    const timers = cartSyncTimers.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
      if (flashTimer.current) clearTimeout(flashTimer.current);
    };
  }, []);

  if (loading) return <LoadingSpinner />;

  const getAmount = (goalId: string) => {
    const selected = cart.find((i) => i.kind === 'GOAL' && i.target_id === goalId);
    return (
      amounts[goalId] ?? (selected ? (selected.amount_cents / 100).toFixed(2) : DEFAULT_GOAL_AMOUNT)
    );
  };

  const inCart = (id: string) => cart.some((i) => i.kind === 'GOAL' && i.target_id === id);

  // Donation-impact preview (#52): a goal's target is fixed, so a pending
  // cart amount (auto top-up included) only grows the numerator.
  const projectedCentsFor = (goal: Goal) => {
    const item = cart.find((i) => i.kind === 'GOAL' && i.target_id === goal.id);
    if (!item) return undefined;
    const index =
      plan?.selections.findIndex((i) => i.kind === 'GOAL' && i.target_id === goal.id) ?? -1;
    const auto = plan?.top_up_rows.find((r) => r.selection_index === index)?.amount_cents ?? 0;
    return goal.current_cents + item.amount_cents + auto;
  };
  const previewPctFor = (goal: Goal) => {
    const projected = projectedCentsFor(goal);
    return projected === undefined ? undefined : (projected / goal.target_cents) * 100;
  };

  const handleAdd = (goal: Goal) => {
    const cents = Math.round(parseFloat(amounts[goal.id] ?? DEFAULT_GOAL_AMOUNT) * 100);
    if (isNaN(cents) || cents < MIN_SPEND_CENTS) return;
    addToCart({
      kind: 'GOAL',
      target_id: goal.id,
      variant_id: null,
      amount_cents: cents,
      label: goal.title,
    });
    setFlashId(goal.id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId((id) => (id === goal.id ? null : id)), 300);
  };

  const syncCartAmount = (goal: Goal, value: string) => {
    const cents = Math.round(parseFloat(value) * 100);
    if (!isNaN(cents) && cents >= MIN_SPEND_CENTS) {
      addToCart({
        kind: 'GOAL',
        target_id: goal.id,
        variant_id: null,
        amount_cents: cents,
        label: goal.title,
      });
    }
  };

  const handleAmountChange = (goal: Goal, value: string) => {
    const sanitized = sanitizeMoneyInput(value);
    setAmounts((a) => ({ ...a, [goal.id]: sanitized }));

    if (!inCart(goal.id)) return;

    if (cartSyncTimers.current[goal.id]) {
      clearTimeout(cartSyncTimers.current[goal.id]);
    }
    cartSyncTimers.current[goal.id] = setTimeout(() => {
      delete cartSyncTimers.current[goal.id];
      syncCartAmount(goal, sanitized);
    }, CART_SYNC_DEBOUNCE_MS);
  };

  const handleAmountBlur = (goal: Goal) => {
    if (cartSyncTimers.current[goal.id]) {
      clearTimeout(cartSyncTimers.current[goal.id]);
      delete cartSyncTimers.current[goal.id];
      if (inCart(goal.id)) {
        syncCartAmount(goal, amounts[goal.id] ?? DEFAULT_GOAL_AMOUNT);
      }
    }

    if (!amounts[goal.id] || !amounts[goal.id]!.trim()) {
      setAmounts((a) => ({ ...a, [goal.id]: DEFAULT_GOAL_AMOUNT }));
    }
  };

  return (
    <div>
      <h2 className="font-display text-3xl uppercase text-off-white mb-2">Support fund goals</h2>
      <p className="font-body text-sm text-off-white/55 mb-6">
        Choose amounts from your goal Pool. Unused amounts top up your selections in proportion.
      </p>
      {goals.map((g) => {
        const unavailable = g.is_active === false;
        return (
          <Card key={g.id} className={`mb-4 ${g.is_complete || unavailable ? 'opacity-50' : ''}`}>
            <div className="flex justify-between items-start mb-2">
              <div>
                <h3 className="font-data font-bold text-lg text-off-white">{g.title}</h3>
                {g.description && (
                  <p className="font-body text-sm text-off-white/55">{g.description}</p>
                )}
                {unavailable && (
                  <span
                    className="inline-block font-mono text-sm tracking-wider uppercase px-2 py-0.5 rounded-sm mt-2"
                    style={{ background: 'var(--danger-tint)', color: 'var(--danger-text)' }}
                  >
                    No longer available
                  </span>
                )}
              </div>
              {!g.is_complete && !unavailable && (
                <div className="flex items-center gap-2 shrink-0 ml-4">
                  <input
                    type="number"
                    step="0.01"
                    min={MIN_SPEND_DOLLARS}
                    className="w-20 px-2 py-1 text-sm"
                    value={getAmount(g.id)}
                    onChange={(e) => handleAmountChange(g, e.target.value)}
                    onBlur={() => handleAmountBlur(g)}
                  />
                  <AddRemoveButton
                    added={inCart(g.id)}
                    onAdd={() => handleAdd(g)}
                    onRemove={() => removeFromCart('GOAL', g.id)}
                    flash={flashId === g.id}
                  />
                  <ShareLinkButton
                    path={`/donate/${eventSlug}?goal=${g.id}`}
                    label="Copy a link that starts a donation with this goal selected"
                  />
                </div>
              )}
            </div>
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
                  <StagedTotal current={g.current_cents} projected={projectedCentsFor(g)} /> raised
                </span>
              )}
              <span className="text-static-value">Goal: {fmt(g.target_cents)}</span>
            </div>
          </Card>
        );
      })}
      {goals.length === 0 && (
        <p className="font-body text-sm text-off-white/55">No active fund goals.</p>
      )}
    </div>
  );
}
