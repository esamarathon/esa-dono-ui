import { useEffect, useState } from 'react';
import type { BroadcastLevel } from '@dono/shared';
import moderatorClient from '../../api/moderator';
import Card from '../../components/Card';
import LoadingSpinner from '../../components/LoadingSpinner';
import { apiErrorMessage } from '../../types';

interface Banner {
  id: string | null;
  message: string;
  level: BroadcastLevel | null;
  is_active: boolean;
  updated_by: string | null;
  updated_at: string | null;
}

const LEVEL_OPTIONS: { value: BroadcastLevel | null; label: string }[] = [
  { value: null, label: 'default' },
  { value: 'INFO', label: 'info' },
  { value: 'WARNING', label: 'warning' },
  { value: 'CRITICAL', label: 'critical' },
];

const LEVEL_PREVIEW_STYLE: Record<
  BroadcastLevel | 'default',
  { background: string; borderLeft: string; color: string }
> = {
  default: {
    background: 'rgba(216, 226, 71, 0.1)',
    borderLeft: '3px solid var(--d-yellow)',
    color: 'var(--off-white)',
  },
  INFO: {
    background: 'rgba(115, 78, 158, 0.15)',
    borderLeft: '3px solid var(--purple)',
    color: 'var(--off-white)',
  },
  WARNING: {
    background: 'rgba(253, 187, 28, 0.15)',
    borderLeft: '3px solid var(--yellow)',
    color: 'var(--off-white)',
  },
  CRITICAL: {
    background: 'rgba(252, 28, 103, 0.15)',
    borderLeft: '3px solid var(--red)',
    color: 'var(--off-white)',
  },
};

// Moderator-tier banner management (#61/#99). Clearing is a soft clear: the
// row keeps its message so it can be re-posted without re-typing.
export default function ModeratorBanner() {
  const [banner, setBanner] = useState<Banner | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [level, setLevel] = useState<BroadcastLevel | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const reload = async () => {
    try {
      const r = await moderatorClient.get('/banner');
      setBanner(r.data);
      setMessage(r.data.message || '');
      setLevel(r.data.level ?? null);
    } catch (e) {
      console.error('Failed to load banner:', e);
    }
  };

  useEffect(() => {
    reload().finally(() => setLoading(false));
  }, []);

  const saveBanner = async () => {
    setError('');
    setSaving(true);
    try {
      const r = await moderatorClient.put('/banner', { message: message.trim(), level });
      setBanner(r.data);
      setMessage(r.data.message || '');
      setLevel(r.data.level ?? null);
    } catch (e) {
      setError(apiErrorMessage(e, 'Failed to save banner'));
    } finally {
      setSaving(false);
    }
  };

  const clearBanner = async () => {
    setError('');
    setSaving(true);
    try {
      await moderatorClient.delete('/banner');
      // Soft clear: reload so the kept message stays in the form for
      // re-posting, with is_active false.
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Failed to clear banner'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div className="max-w-2xl mx-auto">
      <h1 className="font-display text-4xl uppercase mb-2">banner</h1>
      <p className="font-body text-sm text-off-white/55 mb-6">
        Site-wide banner, affects all channels. Clearing keeps the message so it can be re-posted.
      </p>

      {banner?.updated_by && banner.updated_at && (
        <p className="font-data text-xs text-off-white/40 mb-4">
          last edited by {banner.updated_by} at {new Date(banner.updated_at).toLocaleString()}
        </p>
      )}

      <Card>
        <div className="space-y-4">
          <div>
            <label className="block font-body text-sm uppercase tracking-wider text-off-white/55 mb-2">
              Banner Message
            </label>
            <textarea
              className="w-full px-3 py-2 text-sm font-body"
              rows={4}
              placeholder="Enter announcement message..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={500}
            />
            <div className="text-xs text-off-white/40 mt-1">{message.length}/500 characters</div>
          </div>

          <div>
            <label
              htmlFor="banner-severity"
              className="block font-body text-sm uppercase tracking-wider text-off-white/55 mb-2"
            >
              Severity
            </label>
            <select
              id="banner-severity"
              className="w-full px-3 py-2 text-sm font-body"
              value={level ?? ''}
              onChange={(e) => setLevel((e.target.value || null) as BroadcastLevel | null)}
            >
              {LEVEL_OPTIONS.map((opt) => (
                <option key={opt.label} value={opt.value ?? ''}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <p className="text-sm" style={{ color: 'var(--red)' }}>
              {error}
            </p>
          )}

          {banner?.is_active && (
            <div
              className="text-xs p-2 rounded-sm"
              style={{ background: 'rgba(216, 226, 71, 0.1)', color: 'var(--d-yellow)' }}
            >
              ✓ Banner is currently active
            </div>
          )}

          <div className="flex gap-2">
            <button onClick={saveBanner} disabled={saving} className="btrl-button flex-1">
              {saving ? 'saving...' : 'save banner'}
            </button>
            {banner?.is_active && (
              <button
                onClick={clearBanner}
                disabled={saving}
                className="btrl-button"
                style={{ background: 'rgba(239, 238, 236, 0.05)' }}
              >
                {saving ? 'clearing...' : 'clear'}
              </button>
            )}
          </div>
        </div>
      </Card>

      {banner?.is_active && (
        <div className="mt-6">
          <h2 className="font-display text-lg uppercase mb-3">Preview</h2>
          <div
            className="px-4 py-3 text-sm rounded-sm whitespace-pre-line"
            style={LEVEL_PREVIEW_STYLE[banner.level ?? 'default']}
          >
            {banner.message}
          </div>
        </div>
      )}
    </div>
  );
}
