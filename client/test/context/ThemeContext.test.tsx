import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { ThemeProvider, useTheme } from '../../src/context/ThemeContext';
import { THEME_VARIANT_KEY, type ThemeVariant } from '../../src/lib/themeVariant';
import { THEME_BOOT_KEY } from '../../src/lib/themeBoot';
import { BOUND_EVENT_CHANGE, BOUND_EVENT_KEY, THEME_MODE_KEY } from '../../src/lib/theme';
import { getPublicEvents } from '../../src/api/events';
import type { PublicEvent } from '../../src/types';

vi.mock('../../src/api/events', () => ({ getPublicEvents: vi.fn(), getPublicEvent: vi.fn() }));
vi.mock('../../src/api/featureFlags', () => ({ getFeatureFlags: vi.fn() }));

import { FeatureFlagsProvider } from '../../src/context/FeatureFlagsContext';
import { getFeatureFlags } from '../../src/api/featureFlags';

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
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(getPublicEvents).mockResolvedValue([]);
  });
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

function pubEvent(id: string, theme: 'winter' | 'summer' | null): PublicEvent {
  return { id, name: id, slug: id, primary_channel_id: null, theme, channels: [] };
}

function renderSeason(variant: ThemeVariant, events: PublicEvent[], boundId: string | null) {
  vi.mocked(getPublicEvents).mockResolvedValue(events);
  localStorage.setItem(THEME_VARIANT_KEY, variant);
  if (boundId) sessionStorage.setItem(BOUND_EVENT_KEY, boundId);
  return render(
    <FeatureFlagsProvider>
      <ThemeProvider>
        <SeasonProbe />
      </ThemeProvider>
    </FeatureFlagsProvider>,
  );
}

describe('ThemeContext Event theme (#402): Event winter/summer/none x default/seasonal/colorblind x 0/1/2+', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    // The seasonal look is the `seasonal-themes` flag's domain: these cases
    // run with the switch on and assert the overlay rules on top of it.
    vi.mocked(getFeatureFlags).mockResolvedValue({
      auctions: false,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: false,
      'seasonal-themes': true,
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('applies the bound Event theme site-wide for the default variant', async () => {
    vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(6); // calendar summer
    renderSeason('default', [pubEvent('e1', 'winter'), pubEvent('e2', 'summer')], 'e1');
    await waitFor(() => expect(document.documentElement.dataset.season).toBe('winter'));
    expect(document.documentElement.dataset.variant).toBeUndefined();
  });

  it('lets the Event theme override the calendar season (Event overrides calendar)', async () => {
    vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(0); // calendar winter
    renderSeason('seasonal', [pubEvent('e1', 'winter'), pubEvent('e2', 'summer')], 'e2');
    await waitFor(() => expect(document.documentElement.dataset.season).toBe('summer'));
  });

  it('themes the site with the single active Event even without a selection', async () => {
    renderSeason('default', [pubEvent('e1', 'summer')], null);
    await waitFor(() => expect(document.documentElement.dataset.season).toBe('summer'));
  });

  it('has no Event branding with 2+ active Events and no selection', async () => {
    renderSeason('default', [pubEvent('e1', 'winter'), pubEvent('e2', 'summer')], null);
    await waitFor(() => expect(getPublicEvents).toHaveBeenCalled());
    expect(document.documentElement.dataset.season).toBeUndefined();
    expect(screen.getByTestId('season')).toHaveTextContent('none');
  });

  it('has no Event branding with no active Event', async () => {
    renderSeason('default', [], null);
    await waitFor(() => expect(getPublicEvents).toHaveBeenCalled());
    expect(document.documentElement.dataset.season).toBeUndefined();
  });

  it('falls back to the calendar for a themeless bound Event (seasonal variant)', async () => {
    vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(0); // calendar winter
    renderSeason('seasonal', [pubEvent('e1', null), pubEvent('e2', 'winter')], 'e1');
    await waitFor(() => expect(document.documentElement.dataset.season).toBe('winter'));
  });

  it('keeps the default variant on the base theme without an Event theme', async () => {
    vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(0); // calendar winter
    renderSeason('default', [pubEvent('e1', null)], null);
    await waitFor(() => expect(getPublicEvents).toHaveBeenCalled());
    expect(document.documentElement.dataset.season).toBeUndefined();
  });

  it('never swaps the colorblind variant, even with a bound Event theme', async () => {
    renderSeason('colorblind', [pubEvent('e1', 'winter')], 'e1');
    await waitFor(() => expect(document.documentElement.dataset.variant).toBe('colorblind'));
    expect(document.documentElement.dataset.season).toBeUndefined();
  });

  it('follows the binding live on the bound-event notification', async () => {
    renderSeason('default', [pubEvent('e1', 'winter'), pubEvent('e2', 'summer')], null);
    await waitFor(() => expect(getPublicEvents).toHaveBeenCalled());
    expect(document.documentElement.dataset.season).toBeUndefined();
    act(() => {
      sessionStorage.setItem(BOUND_EVENT_KEY, 'e1');
      window.dispatchEvent(new Event(BOUND_EVENT_CHANGE));
    });
    await waitFor(() => expect(document.documentElement.dataset.season).toBe('winter'));
  });

  it('applies the calendar season for the seasonal variant alongside the mode', async () => {
    vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(0); // calendar winter
    localStorage.setItem(THEME_MODE_KEY, 'light');
    renderSeason('seasonal', [], null);
    await waitFor(() => expect(document.documentElement.dataset.season).toBe('winter'));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.dataset.variant).toBeUndefined();
  });

  it('marks the colourblind variant on the root in either mode', async () => {
    localStorage.setItem(THEME_MODE_KEY, 'dark');
    renderSeason('colorblind', [pubEvent('e1', 'winter')], null);
    await waitFor(() => expect(document.documentElement.dataset.variant).toBe('colorblind'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.season).toBeUndefined();
    expect(screen.getByTestId('variant')).toHaveTextContent('colorblind');
  });
  it('takes no seasonal overlay at all while the seasonal-themes flag is off', async () => {
    vi.mocked(getFeatureFlags).mockResolvedValue({
      auctions: false,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: false,
      'seasonal-themes': false,
    });
    vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(0); // calendar winter
    renderSeason('seasonal', [pubEvent('e1', 'winter')], 'e1');
    await waitFor(() => expect(getFeatureFlags).toHaveBeenCalled());
    await waitFor(() => expect(getPublicEvents).toHaveBeenCalled());
    expect(document.documentElement.dataset.season).toBeUndefined();
    expect(screen.getByTestId('season')).toHaveTextContent('none');
  });
});

describe('ThemeContext pre-paint overlay (#449): the default palette never replaces a seasonal one', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.mocked(getFeatureFlags).mockResolvedValue({
      auctions: false,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: false,
      'seasonal-themes': true,
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('stands by the recorded season until the flag and the Event list are in', async () => {
    vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(6); // calendar summer
    let resolveEvents: (events: PublicEvent[]) => void = () => {};
    vi.mocked(getPublicEvents).mockReturnValue(
      new Promise<PublicEvent[]>((resolve) => {
        resolveEvents = resolve;
      }),
    );
    localStorage.setItem(THEME_VARIANT_KEY, 'seasonal');
    localStorage.setItem(THEME_BOOT_KEY, JSON.stringify({ variant: 'seasonal', season: 'winter' }));

    render(
      <FeatureFlagsProvider>
        <ThemeProvider>
          <SeasonProbe />
        </ThemeProvider>
      </FeatureFlagsProvider>,
    );

    // first paint: the last visit's winter, not the base theme
    expect(document.documentElement.dataset.season).toBe('winter');
    expect(screen.getByTestId('season')).toHaveTextContent('winter');

    // the fetch lands: the calendar says summer, so the guess is corrected
    await act(async () => {
      resolveEvents([]);
    });
    await waitFor(() => expect(document.documentElement.dataset.season).toBe('summer'));
    expect(screen.getByTestId('season')).toHaveTextContent('summer');
  });

  it('ignores a recording made for another variant', () => {
    localStorage.setItem(THEME_VARIANT_KEY, 'seasonal');
    localStorage.setItem(THEME_BOOT_KEY, JSON.stringify({ variant: 'default', season: 'winter' }));
    renderSeason('seasonal', [], null);
    expect(document.documentElement.dataset.season).toBeUndefined();
    expect(screen.getByTestId('season')).toHaveTextContent('none');
  });

  it('records the resolved overlay for the next load', async () => {
    vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(0); // calendar winter
    renderSeason('seasonal', [], null);
    await waitFor(() => expect(document.documentElement.dataset.season).toBe('winter'));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem(THEME_BOOT_KEY) ?? 'null')).toEqual({
        variant: 'seasonal',
        season: 'winter',
      }),
    );
  });

  it('records the colourblind variant taking no season', async () => {
    renderSeason('colorblind', [pubEvent('e1', 'winter')], 'e1');
    await waitFor(() => expect(document.documentElement.dataset.variant).toBe('colorblind'));
    expect(JSON.parse(localStorage.getItem(THEME_BOOT_KEY) ?? 'null')).toEqual({
      variant: 'colorblind',
      season: null,
    });
  });
});
