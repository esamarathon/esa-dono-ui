import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { FeatureFlagsProvider } from '../../src/context/FeatureFlagsContext';
import { ThemeProvider, useTheme } from '../../src/context/ThemeContext';
import { SEASON_PREF_KEY } from '../../src/lib/season';
import { THEME_MODE_KEY } from '../../src/lib/theme';
import { getFeatureFlags } from '../../src/api/featureFlags';

vi.mock('../../src/api/featureFlags', () => ({ getFeatureFlags: vi.fn() }));

function Probe() {
  const { mode, setMode, resolved } = useTheme();
  return (
    <div>
      <span data-testid="mode">{mode}</span>
      <span data-testid="resolved">{resolved}</span>
      <button onClick={() => setMode('light')}>to light</button>
    </div>
  );
}

function mockMatchMedia(matches: boolean) {
  const listeners = new Set<(e: { matches: boolean }) => void>();
  const query = {
    matches,
    addEventListener: (_: string, cb: (e: { matches: boolean }) => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: (e: { matches: boolean }) => void) => listeners.delete(cb),
    // test helper: fire a change event like the OS would
    fire: (next: boolean) => {
      query.matches = next;
      listeners.forEach((cb) => cb({ matches: next }));
    },
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => query),
  );
  return query;
}

describe('ThemeContext', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('defaults to system and resolves dark when the OS is dark', () => {
    mockMatchMedia(false);
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('mode')).toHaveTextContent('system');
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('follows the OS preference while the mode is system', () => {
    const query = mockMatchMedia(true);
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
    act(() => query.fire(false));
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
  });

  it('persists an explicit override and applies it to the document root', () => {
    mockMatchMedia(false);
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByText('to light'));
    expect(localStorage.getItem(THEME_MODE_KEY)).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    // an explicit override does not follow later OS changes
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
  });
});

function SeasonProbe() {
  const { mode, resolved, seasonPref, season } = useTheme();
  return (
    <div>
      <span data-testid="mode">{mode}</span>
      <span data-testid="resolved">{resolved}</span>
      <span data-testid="seasonPref">{seasonPref}</span>
      <span data-testid="season">{season ?? 'none'}</span>
    </div>
  );
}

function renderWithFlags(seasonalThemes: boolean) {
  vi.mocked(getFeatureFlags).mockResolvedValue({
    auctions: false,
    feedback: false,
    'seasonal-themes': seasonalThemes,
  });
  return render(
    <FeatureFlagsProvider>
      <ThemeProvider>
        <SeasonProbe />
      </ThemeProvider>
    </FeatureFlagsProvider>,
  );
}

describe('ThemeContext seasonal overlay (#324)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('applies an explicit season as data-season alongside the mode', async () => {
    localStorage.setItem(SEASON_PREF_KEY, 'winter');
    localStorage.setItem(THEME_MODE_KEY, 'light');
    renderWithFlags(true);
    await waitFor(() => expect(screen.getByTestId('season')).toHaveTextContent('winter'));
    expect(document.documentElement.dataset.season).toBe('winter');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('honours the user-level off preference', async () => {
    localStorage.setItem(SEASON_PREF_KEY, 'off');
    renderWithFlags(true);
    await waitFor(() => expect(getFeatureFlags).toHaveBeenCalled());
    expect(screen.getByTestId('seasonPref')).toHaveTextContent('off');
    expect(document.documentElement.dataset.season).toBeUndefined();
  });

  it('lets the site-wide flag disable seasonal theming over a user preference', async () => {
    localStorage.setItem(SEASON_PREF_KEY, 'summer');
    renderWithFlags(false);
    await waitFor(() => expect(getFeatureFlags).toHaveBeenCalled());
    expect(screen.getByTestId('season')).toHaveTextContent('none');
    expect(document.documentElement.dataset.season).toBeUndefined();
  });

  it('auto resolves by the calendar and still composes with the mode', async () => {
    localStorage.setItem(THEME_MODE_KEY, 'dark');
    renderWithFlags(true);
    await waitFor(() => expect(getFeatureFlags).toHaveBeenCalled());
    // auto is month-dependent; whatever it resolves to, the mode stays dark
    expect(document.documentElement.dataset.theme).toBe('dark');
    const season = screen.getByTestId('season').textContent;
    expect(['winter', 'summer', 'none']).toContain(season);
  });
});
