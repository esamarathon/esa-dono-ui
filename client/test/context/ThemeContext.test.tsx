import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { FeatureFlagsProvider } from '../../src/context/FeatureFlagsContext';
import { ThemeProvider, useTheme } from '../../src/context/ThemeContext';
import { THEME_VARIANT_KEY } from '../../src/lib/themeVariant';
import { seasonForMonth } from '../../src/lib/season';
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
  const { mode, resolved, variant, season } = useTheme();
  return (
    <div>
      <span data-testid="mode">{mode}</span>
      <span data-testid="resolved">{resolved}</span>
      <span data-testid="variant">{variant}</span>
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

describe('ThemeContext seasonal and colourblind variants (#324, #330)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('applies the calendar season for the seasonal variant alongside the mode', async () => {
    localStorage.setItem(THEME_VARIANT_KEY, 'seasonal');
    localStorage.setItem(THEME_MODE_KEY, 'light');
    renderWithFlags(true);
    const expected = seasonForMonth(new Date().getMonth());
    await waitFor(() => expect(getFeatureFlags).toHaveBeenCalled());
    expect(document.documentElement.dataset.theme).toBe('light');
    if (expected) {
      await waitFor(() => expect(document.documentElement.dataset.season).toBe(expected));
    } else {
      expect(document.documentElement.dataset.season).toBeUndefined();
    }
    expect(document.documentElement.dataset.variant).toBeUndefined();
  });

  it('lets the site-wide flag disable seasonal theming over a stored choice', async () => {
    localStorage.setItem(THEME_VARIANT_KEY, 'seasonal');
    renderWithFlags(false);
    await waitFor(() => expect(getFeatureFlags).toHaveBeenCalled());
    expect(screen.getByTestId('season')).toHaveTextContent('none');
    expect(document.documentElement.dataset.season).toBeUndefined();
  });

  it('marks the colourblind variant on the root in either mode', async () => {
    localStorage.setItem(THEME_VARIANT_KEY, 'colorblind');
    localStorage.setItem(THEME_MODE_KEY, 'dark');
    renderWithFlags(false);
    await waitFor(() => expect(document.documentElement.dataset.variant).toBe('colorblind'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.season).toBeUndefined();
  });

  it('keeps the colourblind variant available when the seasonal flag is off', async () => {
    localStorage.setItem(THEME_VARIANT_KEY, 'colorblind');
    renderWithFlags(false);
    await waitFor(() => expect(getFeatureFlags).toHaveBeenCalled());
    expect(screen.getByTestId('variant')).toHaveTextContent('colorblind');
    expect(document.documentElement.dataset.variant).toBe('colorblind');
  });
});
