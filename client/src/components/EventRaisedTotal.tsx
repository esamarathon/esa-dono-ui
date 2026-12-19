import { useEffect, useState } from 'react';
import { getEventTotal } from '../api/campaign';
import { EVENT_TOTAL_POLL_MS } from '../config';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import { fmt } from '../utils/money';

/**
 * The Event's money raised so far, on its donation page, behind the
 * `event-total` feature flag (default off). With the flag off the donor site
 * shows no total, as since #148: the stream overlay owns the public
 * fundraising display. The figure is the same money total the overlay reads
 * (`GET /api/campaign?event=<slug>`, `lib/donationTotals.ts`). Hidden until
 * the first read succeeds; a failed refresh keeps the last figure.
 */
export default function EventRaisedTotal({ eventSlug }: { eventSlug: string }) {
  const { flags } = useFeatureFlags();
  const enabled = flags['event-total'];
  const [cents, setCents] = useState<number | null>(null);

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

  if (!enabled || cents === null) return null;
  return (
    <p className="font-data text-sm" aria-live="polite">
      Raised so far: <span className="text-d-yellow">{fmt(cents)}</span>
    </p>
  );
}
