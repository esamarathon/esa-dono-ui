import { useEffect, useState } from 'react';
import type { BroadcastLevel } from '@dono/shared';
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

/** The dismissed banner version; a broken or blocked localStorage never throws. */
function readDismissedVersion(): string | null {
  try {
    return localStorage.getItem(BANNER_DISMISS_KEY);
  } catch {
    return null;
  }
}

/** Remember the dismissed banner version; a broken or blocked store never throws. */
function writeDismissedVersion(updatedAt: string): void {
  try {
    localStorage.setItem(BANNER_DISMISS_KEY, updatedAt);
  } catch {
    // The dismissal still holds for this visit; only the persistence is lost.
  }
}

// level → style map (#68). `null`/undefined renders the original fixed style
// unchanged, so the banner remains non-breaking for existing broadcasts.
const LEVEL_STYLES: Record<
  BroadcastLevel | 'default',
  { background: string; borderBottom: string; color: string; fontWeight?: number }
> = {
  default: {
    background:
      'linear-gradient(90deg, rgba(216, 226, 71, 0.15) 0%, rgba(216, 226, 71, 0.05) 100%)',
    borderBottom: '1px solid rgba(216, 226, 71, 0.2)',
    color: 'var(--off-white)',
  },
  INFO: {
    background: 'linear-gradient(90deg, rgba(115, 78, 158, 0.2) 0%, rgba(115, 78, 158, 0.08) 100%)',
    borderBottom: '1px solid rgba(115, 78, 158, 0.3)',
    color: 'var(--off-white)',
  },
  WARNING: {
    background: 'linear-gradient(90deg, rgba(253, 187, 28, 0.25) 0%, rgba(253, 187, 28, 0.1) 100%)',
    borderBottom: '1px solid rgba(253, 187, 28, 0.4)',
    color: 'var(--off-white)',
    fontWeight: 600,
  },
  CRITICAL: {
    background:
      'linear-gradient(90deg, rgba(252, 28, 103, 0.35) 0%, rgba(252, 28, 103, 0.15) 100%)',
    // #fc1c67 (--red) instead of the var() form — jsdom/cssstyle fails to
    // parse a border shorthand containing var() when it follows a
    // multi-stop gradient background, silently dropping the computed style
    // (see BroadcastBanner.test.tsx). The rendered color is identical.
    borderBottom: '2px solid #fc1c67',
    color: 'var(--off-white)',
    fontWeight: 700,
  },
};

export default function BroadcastBanner() {
  const [broadcast, setBroadcast] = useState<BannerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(readDismissedVersion);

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
    writeDismissedVersion(updatedAt);
    setDismissedVersion(updatedAt);
  };

  const style = LEVEL_STYLES[broadcast?.level ?? 'default'];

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
        style={{ color: 'var(--off-white)', opacity: 0.7 }}
      >
        dismiss
      </button>
    </div>
  );
}
