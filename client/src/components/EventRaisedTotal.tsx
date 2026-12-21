import { useEffect, useRef, useState } from 'react';
import { getEventTotal } from '../api/campaign';
import { EVENT_TOTAL_COIN_MS, EVENT_TOTAL_COUNT_UP_MS, EVENT_TOTAL_POLL_MS } from '../config';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import { fmt } from '../utils/money';

/** prefers-reduced-motion: the total then changes in place, with no count-up or coin. */
function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * The Event's money raised so far, on its donation page, behind the
 * `event-total` feature flag (default off). With the flag off the donor site
 * shows no total, as since #148: the stream overlay owns the public
 * fundraising display. The figure is the same money total the overlay reads
 * (`GET /api/campaign?event=<slug>`, `lib/donationTotals.ts`). Hidden until
 * the first read succeeds; a failed refresh keeps the last figure.
 *
 * An increase counts up to the new total and pops the ProgressBar's coin and
 * "+$X" gain (`animate-coin-bounce` / `animate-plus-float`). The first figure
 * and any decrease (a refund or chargeback) show at once, without the coin.
 * Screen readers hear only the settled total, never the in-between figures.
 *
 * Rendered as a block `<span>` so it fits inside the Event picker's card
 * buttons as well as the donation page header. `announce={false}` (the picker
 * cards) drops the live region: the settled total stays in the card's
 * accessible name, but several cards never announce over each other.
 *
 * `size="lg"` (the donation page header) sets the figure in large display type
 * and pushes it to the far end of its flex row, opposite the Event name; on a
 * narrow screen it wraps to its own line, still right-aligned.
 */
export default function EventRaisedTotal({
  eventSlug,
  announce = true,
  size = 'sm',
}: {
  eventSlug: string;
  announce?: boolean;
  size?: 'sm' | 'lg';
}) {
  const { flags } = useFeatureFlags();
  const enabled = flags['event-total'];
  const [cents, setCents] = useState<number | null>(null);
  /** The figure on screen; trails `cents` while counting up. */
  const [shown, setShown] = useState<number | null>(null);
  const shownRef = useRef<number | null>(null);
  /** The latest increase, keyed so back-to-back gains restart the coin. */
  const [gain, setGain] = useState<{ cents: number; key: number } | null>(null);

  useEffect(() => {
    setCents(null);
    if (!enabled) return;
    let active = true;
    const load = () =>
      getEventTotal(eventSlug)
        .then((total) => {
          if (active) setCents(total);
        })
        .catch(() => {});
    void load();
    const timer = setInterval(load, EVENT_TOTAL_POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [enabled, eventSlug]);

  useEffect(() => {
    const from = shownRef.current;
    const settle = (value: number | null) => {
      shownRef.current = value;
      setShown(value);
    };
    if (cents === null || from === null || cents <= from || prefersReducedMotion()) {
      settle(cents);
      setGain(null);
      return;
    }
    setGain({ cents: cents - from, key: Date.now() });
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / EVENT_TOTAL_COUNT_UP_MS);
      const eased = 1 - (1 - t) ** 3;
      settle(Math.round(from + (cents - from) * eased));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    const coinTimer = setTimeout(() => setGain(null), EVENT_TOTAL_COIN_MS);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(coinTimer);
    };
  }, [cents]);

  if (!enabled || cents === null || shown === null) return null;
  return (
    <span className={`block font-data text-sm ${size === 'lg' ? 'ml-auto text-right' : ''}`}>
      Raised so far:{' '}
      <span className="relative inline-block">
        <span
          className={`text-d-yellow tabular-nums ${size === 'lg' ? 'font-display text-3xl leading-none' : ''}`}
          aria-hidden="true"
        >
          {fmt(shown)}
        </span>
        {gain && (
          <span
            key={gain.key}
            className="absolute right-0 bottom-full flex items-center gap-1 pointer-events-none"
            aria-hidden="true"
            data-testid="event-total-gain"
          >
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-yellow text-dark-gray font-mono font-bold text-sm shadow-md animate-coin-bounce select-none border border-d-yellow">
              🪙
            </span>
            <span className="font-data font-bold text-sm text-d-yellow px-1.5 rounded-sm border border-[var(--border)] bg-[var(--surface-raised)] shadow-md animate-plus-float select-none whitespace-nowrap">
              +{fmt(gain.cents)}
            </span>
          </span>
        )}
        <span className="sr-only" aria-live={announce ? 'polite' : undefined}>
          {fmt(cents)}
        </span>
      </span>
    </span>
  );
}
