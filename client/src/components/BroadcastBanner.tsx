import { useEffect, useState } from 'react';
import type { BroadcastLevel } from '@dono/shared';
import { bannerLevelStyle } from '../lib/bannerLevelStyle';
import { readStorage, writeStorage } from '../lib/storage';
import client from '../api/client';
import { CAMPAIGN_POLL_MS } from '../config';

// Minimal public banner shape from `GET /api/banner` (#100) — the route never
// returns updated_by or is_active.
interface BannerResponse {
  id: string | null;
  message: string | null;
  level: BroadcastLevel | null;
  updated_at: string | null;
}

/** Key holding the `updated_at` of the banner version this visitor dismissed. */
const BANNER_DISMISS_KEY = 'dono_banner_dismissed';

export default function BroadcastBanner() {
  const [broadcast, setBroadcast] = useState<BannerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(() =>
    readStorage(BANNER_DISMISS_KEY),
  );

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const response = await client.get('/banner');
        if (!cancelled) setBroadcast(response.data);
      } catch (e) {
        // Keep the last banner on a failed poll; only the first load blanks it.
        console.error('Failed to load banner:', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    const timer = setInterval(load, CAMPAIGN_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const message = broadcast?.message ?? null;
  const updatedAt = broadcast?.updated_at ?? null;

  // Dismissal is remembered per banner version: an edit (new updated_at) shows
  // the banner again for everyone (#61). Per-browser, not per-account.
  if (loading || !message || (updatedAt !== null && updatedAt === dismissedVersion)) {
    return null;
  }

  const dismiss = () => {
    if (!updatedAt) return;
    writeStorage(BANNER_DISMISS_KEY, updatedAt);
    setDismissedVersion(updatedAt);
  };

  const style = bannerLevelStyle(broadcast?.level);

  return (
    <div className="relative">
      <div className="px-4 py-3 text-sm text-center font-body whitespace-pre-line" style={style}>
        {message}
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss banner"
        className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 text-xs font-data uppercase tracking-wider"
        style={{ color: 'var(--text)', opacity: 0.7 }}
      >
        dismiss
      </button>
    </div>
  );
}
