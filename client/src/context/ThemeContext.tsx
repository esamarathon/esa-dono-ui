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
import {
  applySeason,
  readSeasonPref,
  resolveSeason,
  writeSeasonPref,
  type Season,
  type SeasonPref,
} from '../lib/season';
import { useFeatureFlags } from './FeatureFlagsContext';

interface ThemeContextValue {
  /** Stored preference: `system` follows the OS until the user overrides it. */
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  /** Concrete theme currently applied to the document root. */
  resolved: ResolvedTheme;
  /** Stored seasonal preference: `auto` follows the calendar (#324). */
  seasonPref: SeasonPref;
  setSeasonPref: (pref: SeasonPref) => void;
  /** Seasonal overlay currently applied; `null` when none (flag off, `off`, or off-season). */
  season: Season | null;
}

// Missing provider reads as "system, dark resolved, no season": fail-safe
// defaults that match the base look, so consumers never crash outside it.
const ThemeContext = createContext<ThemeContextValue>({
  mode: 'system',
  setMode: () => {},
  resolved: 'dark',
  seasonPref: 'auto',
  setSeasonPref: () => {},
  season: null,
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { flags } = useFeatureFlags();
  const [mode, setModeState] = useState<ThemeMode>(readThemeMode);
  const [systemLight, setSystemLight] = useState<boolean>(systemPrefersLight);
  const [seasonPref, setSeasonPrefState] = useState<SeasonPref>(readSeasonPref);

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
  // off state wins over every per-browser preference.
  const season = flags['seasonal-themes'] ? resolveSeason(seasonPref, new Date().getMonth()) : null;

  useEffect(() => {
    applyTheme(resolved);
  }, [resolved]);

  useEffect(() => {
    applySeason(season);
  }, [season]);

  const setMode = useCallback((next: ThemeMode) => {
    writeThemeMode(next);
    setModeState(next);
  }, []);

  const setSeasonPref = useCallback((next: SeasonPref) => {
    writeSeasonPref(next);
    setSeasonPrefState(next);
  }, []);

  const value = useMemo(
    () => ({ mode, setMode, resolved, seasonPref, setSeasonPref, season }),
    [mode, setMode, resolved, seasonPref, setSeasonPref, season],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
