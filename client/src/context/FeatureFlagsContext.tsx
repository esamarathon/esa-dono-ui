import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getFeatureFlags, type PublicFeatureFlags } from '../api/featureFlags';

/**
 * Public feature flags, fetched once at boot (#93). Every flag counts as
 * disabled while the fetch is in progress or if it fails, so a gated feature
 * never flashes on before its real value is known.
 */
const DEFAULT_FLAGS: PublicFeatureFlags = {
  auctions: false,
  'auto-approve-custom-entries': false,
  'auto-poll-pick': false,
  'auto-poll-pick-with-comment': false,
  'auto-target-pick-with-comment': false,
  feedback: false,
  'seasonal-themes': false,
};

interface FeatureFlagsContextValue {
  flags: PublicFeatureFlags;
  loading: boolean;
}

// Missing provider reads as "all disabled, nothing loading": fail-safe, and no
// consumer spins forever.
const FeatureFlagsContext = createContext<FeatureFlagsContextValue>({
  flags: DEFAULT_FLAGS,
  loading: false,
});

export function FeatureFlagsProvider({ children }: { children: ReactNode }) {
  const [flags, setFlags] = useState<PublicFeatureFlags>(DEFAULT_FLAGS);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getFeatureFlags()
      .then(setFlags)
      .catch(() => setFlags(DEFAULT_FLAGS))
      .finally(() => setLoading(false));
  }, []);

  return (
    <FeatureFlagsContext.Provider value={{ flags, loading }}>
      {children}
    </FeatureFlagsContext.Provider>
  );
}

export function useFeatureFlags(): FeatureFlagsContextValue {
  return useContext(FeatureFlagsContext);
}
