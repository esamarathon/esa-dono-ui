import { useEffect, useRef, useState } from 'react';
import { getEventTotal } from '../api/campaign';
import { EVENT_TOTAL_COIN_MS, EVENT_TOTAL_COUNT_UP_MS, EVENT_TOTAL_POLL_MS } from '../config';
import { fmt } from '../utils/money';

/** prefers-reduced-motion: the total then changes in place, with no count-up or coin. */
function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * One Event's money raised so far (#581): the same money total the stream
 * overlay reads (`GET /api/campaign?event=<slug>`, `lib/donationTotals.ts`).
 * Always shown — the `event-total` flag is gone (#581 decision 5); this
 * replaces the flag-gated page-header total of #148's opt-in exception.
 * Hidden until the first read succeeds; a failed refresh keeps the last
 * figure. While the tab is hidden no reads are sent, and showing the tab
 * again re-reads at once (decision 11).
 *
 * An increase counts up to the new total and pops a coin and "+$X" gain
 * (`animate-coin-bounce` / `animate-plus-float`), drawn over the figure and
 * floating away from it. Over it, not above it: the navbar pins this figure at
 * the top of a phone screen when scrolled (#581), and a gain popping up from
 * above would float off the screen at once and never be seen. The first figure
 * and any decrease (a refund or chargeback) show at once, without the coin.
 * Screen readers hear only the settled total, never the in-between figures.
 *
 * `variant="card"` (the Event picker's cards) is an inline "Raised so far:
 * $X". `variant="nav"` (the navbar total, #581) is the bold display figure
 * alone, so the caller can pair it with the Event name ("raised at NAME");
 * `compact` (nav only) shrinks that figure while a phone shows the navbar's
 * sticky row alone. `announce={false}` (picker cards and the navbar's
 * multi-Event buttons)
 * drops the live region: the settled total stays in the accessible name, but
 * several figures never announce over each other.
 */
export default function EventRaisedTotal({
  eventSlug,
  announce = true,
  variant = 'card',
  compact = false,
}: {
  eventSlug: string;
  announce?: boolean;
  variant?: 'card' | 'nav';
  /** Nav only: the figure shrinks while a phone shows the sticky row alone. */
  compact?: boolean;
}) {
  const [cents, setCents] = useState<number | null>(null);
  /** The figure on screen; trails `cents` while counting up. */
  const [shown, setShown] = useState<number | null>(null);
  const shownRef = useRef<number | null>(null);
  /** The latest increase, keyed so back-to-back gains restart the coin. */
  const [gain, setGain] = useState<{ cents: number; key: number } | null>(null);

  useEffect(() => {
    setCents(null);
    let active = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const load = () =>
      getEventTotal(eventSlug)
        .then((total) => {
          if (active) setCents(total);
        })
        .catch(() => {});
    // A hidden tab sends no total requests (decision 11): the poll only runs
    // while the tab is shown, and showing it again reads fresh at once.
    const sync = () => {
      if (document.hidden) {
        if (timer !== null) {
          clearInterval(timer);
          timer = null;
        }
        return;
      }
      if (timer === null) timer = setInterval(load, EVENT_TOTAL_POLL_MS);
      load();
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      active = false;
      if (timer !== null) clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [eventSlug]);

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

  if (cents === null || shown === null) return null;
  const figure = (
    <span className="relative inline-block">
      <span className="text-d-yellow tabular-nums" aria-hidden="true">
        {fmt(shown)}
      </span>
      {gain && (
        <span
          key={gain.key}
          className="absolute inset-0 flex items-center justify-center gap-1 pointer-events-none"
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
  );
  if (variant === 'nav')
    return (
      <span
        className={`block font-display font-bold leading-none ${
          compact ? 'text-base lg:text-3xl' : 'text-2xl lg:text-3xl'
        }`}
      >
        {figure}
      </span>
    );
  return <span className="block font-data text-sm">Raised so far: {figure}</span>;
}
