import { useEffect, useState } from 'react';
import { FEATURE_FLAG_NAMES } from '@dono/shared';
import adminClient from '../../api/admin';
import Card from '../../components/Card';
import LoadingSpinner from '../../components/LoadingSpinner';
import { apiErrorMessage } from '../../types';

export interface FeatureFlag {
  id: string;
  name: string;
  description: string | null;
  is_enabled: boolean;
  created_at: string;
  updated_at: string;
}

// Toggles only (#97): flags are created by migrations and the seed, so the page
// lists them with a read-only description and an on/off toggle. Only catalogued
// flags are listed; a retired flag's row (kept as migration history) is hidden
// (#402).
export default function AdminFeatureFlags() {
  const [flags, setFlags] = useState<FeatureFlag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const reload = () =>
    adminClient.get('/feature-flags').then((r) => {
      const rows = r.data as FeatureFlag[];
      setFlags(
        rows.filter((flag) => (FEATURE_FLAG_NAMES as readonly string[]).includes(flag.name)),
      );
    });

  useEffect(() => {
    reload().finally(() => setLoading(false));
  }, []);

  const toggleFlag = async (name: string, currentState: boolean) => {
    try {
      await adminClient.patch(`/feature-flags/${name}`, { enabled: !currentState });
      await reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Failed to update feature flag'));
    }
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div className="max-w-3xl mx-auto">
      <h1 className="font-display text-4xl uppercase mb-6">feature flags</h1>
      <p className="font-body text-sm text-off-white/55 mb-6">
        Feature flags control which features are enabled. All flags are disabled by default and must
        be explicitly toggled on.
      </p>

      {error && (
        <p className="mb-4 text-sm" style={{ color: 'var(--danger-text)' }}>
          {error}
        </p>
      )}

      <div className="space-y-3">
        {flags.map((flag) => (
          <Card key={flag.id}>
            <div className="flex justify-between items-start gap-4">
              <div className="flex-1 min-w-0 break-words">
                <h3 className="font-data font-bold text-base mb-1">{flag.name}</h3>
                {flag.description && (
                  <p className="font-body text-sm text-off-white/55 mb-2">{flag.description}</p>
                )}
                <p className="font-data text-xs text-off-white/40">
                  Status:{' '}
                  <span
                    style={{ color: flag.is_enabled ? 'var(--ok-text)' : 'var(--danger-text)' }}
                  >
                    {flag.is_enabled ? 'ENABLED' : 'DISABLED'}
                  </span>
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => toggleFlag(flag.name, flag.is_enabled)}
                  className="btrl-button text-xs py-1 px-2"
                  style={{
                    background: flag.is_enabled ? 'var(--ok-tint)' : 'var(--danger-tint)',
                    color: flag.is_enabled ? 'var(--ok-text)' : 'var(--danger-text)',
                  }}
                >
                  {flag.is_enabled ? 'disable' : 'enable'}
                </button>
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
