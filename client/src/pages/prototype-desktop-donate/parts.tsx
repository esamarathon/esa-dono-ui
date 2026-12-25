// PROTOTYPE — THROWAWAY (#576). Small controls only: no shared layout, so every
// variant stays free to arrange the page its own way.
import { useEffect, useState } from 'react';
import { sanitizeMoneyInput } from '../../utils/money';
import type { Line, Model } from './model';

/** Dollar field for one chosen poll option or target. */
export function LineAmount({ m, line }: { m: Model; line: Line }) {
  const [text, setText] = useState(String(line.cents / 100));
  useEffect(() => setText(String(line.cents / 100)), [line.cents]);
  return (
    <span className="inline-flex items-center gap-1 font-data text-sm">
      $
      <input
        aria-label={`Amount for ${line.label}`}
        inputMode="decimal"
        className="w-20 px-2 py-1 tabular-nums"
        value={text}
        onChange={(e) => {
          const next = sanitizeMoneyInput(e.target.value);
          setText(next);
          const cents = Math.round(Number(next) * 100);
          if (cents >= 100 && !next.endsWith('.')) m.setCents(line.id, cents);
        }}
        onBlur={() => setText(String(line.cents / 100))}
      />
    </span>
  );
}

/** Free amount field; the preset buttons belong to each variant. */
export function AmountField({ m, className = '' }: { m: Model; className?: string }) {
  return (
    <input
      aria-label="Donation amount ($)"
      inputMode="decimal"
      className={`px-3 py-2 tabular-nums ${className}`}
      value={m.amount}
      onChange={(e) => m.setAmount(sanitizeMoneyInput(e.target.value))}
    />
  );
}

/** Thin bar used where the 16px ProgressBar is too heavy. */
export function Meter({ value, max, warn }: { value: number; max: number; warn?: boolean }) {
  return (
    <span
      className="block h-1.5 rounded-sm overflow-hidden"
      style={{ background: 'var(--track)' }}
      aria-hidden="true"
    >
      <span
        className="block h-full rounded-sm"
        style={{
          width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%`,
          background: warn ? 'var(--warn)' : 'var(--accent)',
        }}
      />
    </span>
  );
}

/** Stream N buttons: the look is the caller's. */
export function StreamPicker({ m, className = '' }: { m: Model; className?: string }) {
  return (
    <div role="group" aria-label="Stream" className={`inline-flex gap-1 ${className}`}>
      {m.event.channels.map((c, i) => {
        const on = c.id === m.streamId;
        return (
          <button
            key={c.id}
            aria-pressed={on}
            className="font-data font-bold text-sm px-3 py-1.5 rounded-sm whitespace-nowrap"
            style={{
              background: on ? 'var(--text)' : 'var(--fill-faint)',
              color: on ? 'var(--bg)' : undefined,
            }}
            onClick={() => m.setStream(c.id)}
          >
            Stream {i + 1}
          </button>
        );
      })}
    </div>
  );
}
