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

interface ThemeContextValue {
  /** Stored preference: `system` follows the OS until the user overrides it. */
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  /** Concrete theme currently applied to the document root. */
  resolved: ResolvedTheme;
}

// Missing provider reads as "system, dark resolved": fail-safe defaults that
// match the pre-theme look, so consumers never crash outside the provider.
const ThemeContext = createContext<ThemeContextValue>({
  mode: 'system',
  setMode: () => {},
  resolved: 'dark',
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readThemeMode);
  const [systemLight, setSystemLight] = useState<boolean>(systemPrefersLight);

  // Follow the OS while the mode is `system`.
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!query) return;
    const onChange = (event: MediaQueryListEvent) => setSystemLight(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const resolved = resolveTheme(mode, systemLight);

  useEffect(() => {
    applyTheme(resolved);
  }, [resolved]);

  const setMode = useCallback((next: ThemeMode) => {
    writeThemeMode(next);
    setModeState(next);
  }, []);

  const value = useMemo(() => ({ mode, setMode, resolved }), [mode, setMode, resolved]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
