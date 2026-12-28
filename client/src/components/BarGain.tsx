import { useEffect, useRef, useState } from 'react';

/** What a bar's live value just gained, e.g. "+$25", for as long as its animation runs. */
// eslint-disable-next-line react-refresh/only-export-components
export function useBarGain(value: number, enabled = true): string | null {
  const [gain, setGain] = useState<string | null>(null);
  const prevValueRef = useRef<number | null>(null);

  useEffect(() => {
    const prev = prevValueRef.current;
    prevValueRef.current = value;
    if (prev === null || !enabled || value <= prev) return;

    setGain(`+$${((value - prev) / 100).toFixed(0)}`);
    const timer = setTimeout(() => setGain(null), 1200);
    return () => clearTimeout(timer);
  }, [value, enabled]);

  return gain;
}

/** The coin and the gained amount, at the end of a bar's fill. */
export function BarGain({ gain, pct }: { gain: string; pct: number }) {
  return (
    <div
      className="absolute top-0 flex items-center gap-1 pointer-events-none z-10"
      style={{
        left: `${Math.max(2, Math.min(96, pct))}%`,
        transform: 'translateX(-50%)',
      }}
      data-testid="progress-animation"
    >
      {/* Spinning Coin */}
      <span
        className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-yellow text-dark-gray font-mono font-bold text-sm shadow-md animate-coin-bounce select-none border border-d-yellow"
        title="Coin"
      >
        🪙
      </span>

      {/* Plus Gain Label */}
      <span className="font-data font-bold text-sm text-yellow text-shadow animate-plus-float select-none whitespace-nowrap">
        {gain}
      </span>
    </div>
  );
}
