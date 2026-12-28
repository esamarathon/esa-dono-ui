import { useEffect, useRef, useState } from 'react';
import { useDraftPledge } from '../../context/DraftPledgeContext';
import { sanitizeMoneyInput } from '../../utils/money';
import { MIN_SPEND_CENTS } from '../../config';

/** Typed money in cents; null when it is empty, no number or below the minimum. */
function parseCents(text: string): number | null {
  const cents = Math.round(parseFloat(text) * 100);
  return isNaN(cents) || cents < MIN_SPEND_CENTS ? null : cents;
}

/**
 * An amount that saves as the donor types. Text that is no valid amount is
 * never saved: it clears the saved amount, so the field and the donation always
 * agree, and `minimumError` says why.
 */
export default function AmountInput({
  label,
  cents,
  minimumError,
  disabled,
  className = '',
  onSave,
}: {
  label: string;
  /** The saved amount, shown whenever the donor is not typing. */
  cents: number | null;
  minimumError: string;
  disabled?: boolean;
  className?: string;
  /** False when the draft refused the change; it is saved again later. */
  onSave: (cents: number | null) => boolean;
}) {
  const { busy } = useDraftPledge();
  const [text, setText] = useState<string | null>(null);
  const unsaved = useRef(false);
  const save = (value: string) => {
    unsaved.current = !onSave(parseCents(value));
  };
  // A catalog refresh refuses edits for a moment (#403): the amount typed
  // meanwhile is saved when it ends.
  useEffect(() => {
    if (!busy && unsaved.current && text !== null) save(text);
    // Only the end of the refresh retries; typing saves on its own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);
  const error = !!text?.trim() && parseCents(text) === null;
  return (
    <div className={className}>
      <input
        type="text"
        inputMode="decimal"
        placeholder="0.00"
        aria-label={label}
        aria-invalid={error || undefined}
        className="w-full h-11 px-3 font-data text-sm tabular-nums disabled:opacity-50"
        value={text ?? (cents === null ? '' : (cents / 100).toFixed(2))}
        disabled={disabled}
        onChange={(e) => {
          const next = sanitizeMoneyInput(e.target.value);
          setText(next);
          save(next);
        }}
        onBlur={() => {
          if (!error && !unsaved.current) setText(null);
        }}
      />
      {error && (
        <p role="alert" className="font-data text-sm mt-1" style={{ color: 'var(--danger-text)' }}>
          {minimumError}
        </p>
      )}
    </div>
  );
}
