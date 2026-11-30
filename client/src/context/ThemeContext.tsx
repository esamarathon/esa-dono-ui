import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  applyTheme,
  readThemeMode,
  resolveTheme,
  systemPrefersLight,
  writeThemeMode,
  type ResolvedTheme,
  type ThemeMode,
} from '../lib/theme';
import { applySeason, type Season } from '../lib/season';
import {
  applyVariant,
  readThemeVariant,
  variantSeason,
  writeThemeVariant,
  type ThemeVariant,
} from '../lib/themeVariant';
import { useFeatureFlags } from './FeatureFlagsContext';

interface ThemeContextValue {
  /** Stored preference: `system` follows the OS until the user overrides it. */
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  /** Concrete theme currently applied to the document root. */
  resolved: ResolvedTheme;
  /** Stored variant: the only user-facing theme choice (#330). */
  variant: ThemeVariant;
  setVariant: (variant: ThemeVariant) => void;
  /** Seasonal overlay currently applied; `null` when none (not `seasonal`, flag off, off-season). */
  season: Season | null;
}

// Missing provider reads as "system, dark resolved, no season": fail-safe
// defaults that match the base look, so consumers never crash outside it.
const ThemeContext = createContext<ThemeContextValue>({
  mode: 'system',
  setMode: () => {},
  resolved: 'dark',
  variant: 'default',
  setVariant: () => {},
  season: null,
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { flags } = useFeatureFlags();
  const [mode, setModeState] = useState<ThemeMode>(readThemeMode);
  const [systemLight, setSystemLight] = useState<boolean>(systemPrefersLight);
  const [variant, setVariantState] = useState<ThemeVariant>(readThemeVariant);

  // Follow the OS while the mode is `system`.
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!query) return;
    const onChange = (event: MediaQueryListEvent) => setSystemLight(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const resolved = resolveTheme(mode, systemLight);

  // The `seasonal-themes` feature flag is the admin-level switch (#324): its
  // off state wins over the `seasonal` variant. `colorblind` needs no flag.
  const season = flags['seasonal-themes'] ? variantSeason(variant, new Date().getMonth()) : null;

  useEffect(() => {
    applyTheme(resolved);
  }, [resolved]);

  // An admin-disabled seasonal flag falls back to the default variant (#330).
  const effectiveVariant: ThemeVariant =
    variant === 'seasonal' && !flags['seasonal-themes'] ? 'default' : variant;

  useEffect(() => {
    applySeason(season);
  }, [season]);

  useEffect(() => {
    applyVariant(effectiveVariant);
  }, [effectiveVariant]);

  const setMode = useCallback((next: ThemeMode) => {
    writeThemeMode(next);
    setModeState(next);
  }, []);

  const setVariant = useCallback((next: ThemeVariant) => {
    writeThemeVariant(next);
    setVariantState(next);
  }, []);

  const value = useMemo(
    () => ({ mode, setMode, resolved, variant, setVariant, season }),
    [mode, setMode, resolved, variant, setVariant, season],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
