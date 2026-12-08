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
  readBoundEventId,
  readThemeMode,
  resolveSeason,
  resolveTheme,
  siteEventTheme,
  systemPrefersLight,
  writeThemeMode,
  BOUND_EVENT_CHANGE,
  type ResolvedTheme,
  type ThemeMode,
  type ThemedEvent,
} from '../lib/theme';
import { applySeason, type Season } from '../lib/season';
import { readThemeBootSeason, writeThemeBoot } from '../lib/themeBoot';
import { useFeatureFlags } from './FeatureFlagsContext';
import {
  applyVariant,
  readThemeVariant,
  writeThemeVariant,
  type ThemeVariant,
} from '../lib/themeVariant';
import { getPublicEvents } from '../api/events';

interface ThemeContextValue {
  /** Stored preference: `system` follows the OS until the user overrides it. */
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  /** Concrete theme currently applied to the document root. */
  resolved: ResolvedTheme;
  /** Stored variant: the only user-facing theme choice (#330). */
  variant: ThemeVariant;
  setVariant: (variant: ThemeVariant) => void;
  /** Seasonal overlay currently applied; `null` when none (the `seasonal-themes` flag off, off-season, or `default` without an Event theme). */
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
  const [mode, setModeState] = useState<ThemeMode>(readThemeMode);
  const [systemLight, setSystemLight] = useState<boolean>(systemPrefersLight);
  const [variant, setVariantState] = useState<ThemeVariant>(readThemeVariant);
  const [activeEvents, setActiveEvents] = useState<ReadonlyArray<ThemedEvent>>([]);
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [boundEventId, setBoundEventId] = useState<string | null>(readBoundEventId);
  const { flags, loading: flagsLoading } = useFeatureFlags();
  // The overlay the last visit recorded; index.html paints it before the
  // bundle runs, so it has to stand here too until the real answer is in (#449).
  const [bootSeason] = useState(() => readThemeBootSeason(variant));

  // Follow the OS while the mode is `system`.
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!query) return;
    const onChange = (event: MediaQueryListEvent) => setSystemLight(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const resolved = resolveTheme(mode, systemLight);

  // The Event theme (#402): the bound Event's `theme` overrides the calendar
  // season site-wide; unbound, the single active Event brands the site. With
  // 2+ active and no selection there is no Event branding and the calendar
  // decides as before. None of it applies while the `seasonal-themes` flag is
  // off.
  useEffect(() => {
    getPublicEvents()
      .then((events) => setActiveEvents(events))
      .catch(() => setActiveEvents([]))
      .finally(() => setEventsLoaded(true));
  }, []);

  // The donate flow persists its Event binding at BOUND_EVENT_KEY and the
  // writers announce each write with BOUND_EVENT_CHANGE (#402).
  useEffect(() => {
    const onBoundEventChange = () => setBoundEventId(readBoundEventId());
    window.addEventListener(BOUND_EVENT_CHANGE, onBoundEventChange);
    return () => window.removeEventListener(BOUND_EVENT_CHANGE, onBoundEventChange);
  }, []);

  const resolvedSeason = resolveSeason(
    variant,
    siteEventTheme(activeEvents, boundEventId),
    new Date().getMonth(),
    flags['seasonal-themes'],
  );

  // Until the flag and the Event list are in, the resolved answer is only a
  // guess (`seasonal-themes` counts as off and no Event is known), so the
  // remembered overlay keeps the first paint seasonal instead of letting the
  // default palette replace it one fetch later (#449).
  const seasonKnown = !flagsLoading && eventsLoaded;
  const season = seasonKnown ? resolvedSeason : (bootSeason ?? resolvedSeason);

  useEffect(() => {
    applyTheme(resolved);
  }, [resolved]);

  useEffect(() => {
    applySeason(season);
    if (seasonKnown) writeThemeBoot({ variant, season });
  }, [season, seasonKnown, variant]);

  useEffect(() => {
    applyVariant(variant);
  }, [variant]);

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
