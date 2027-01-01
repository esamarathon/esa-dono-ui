import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ThemeProvider } from '../../src/context/ThemeContext';
import ThemeVariantSelect from '../../src/components/ThemeVariantSelect';
import { THEME_VARIANT_KEY } from '../../src/lib/themeVariant';
import { seasonForMonth } from '../../src/lib/season';
import { getPublicEvents } from '../../src/api/events';

vi.mock('../../src/api/events', () => ({
  getPublicEvent: vi.fn(),
  getPublicEvents: vi.fn().mockResolvedValue([]),
}));
vi.mock('../../src/api/featureFlags', () => ({
  getFeatureFlags: vi.fn().mockResolvedValue({
    auctions: false,
    'auto-approve-custom-entries': false,
    feedback: false,
    'seasonal-themes': true,
  }),
}));

import { FeatureFlagsProvider } from '../../src/context/FeatureFlagsContext';

describe('ThemeVariantSelect', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('offers exactly seasonal, standard and colorblind, none disabled (#402)', async () => {
    render(
      <FeatureFlagsProvider>
        <ThemeProvider>
          <ThemeVariantSelect />
        </ThemeProvider>
      </FeatureFlagsProvider>,
    );
    const select = await screen.findByRole('combobox', { name: 'theme variant' });
    const options = Array.from(select.querySelectorAll('option'));
    expect(options.map((o) => o.value)).toEqual(['seasonal', 'default', 'colorblind']);
    // `default` is the donor's opt-out of the seasonal changes: shown as "standard".
    expect(options.map((o) => o.textContent)).toEqual(['seasonal', 'standard', 'colorblind']);
    // the seasonal-themes flag gates the overlay, never the choice itself
    expect(options.every((o) => !o.disabled)).toBe(true);
  });

  it('applies and persists the colourblind variant', async () => {
    render(
      <FeatureFlagsProvider>
        <ThemeProvider>
          <ThemeVariantSelect />
        </ThemeProvider>
      </FeatureFlagsProvider>,
    );
    const select = await screen.findByRole('combobox', { name: 'theme variant' });
    fireEvent.change(select, { target: { value: 'colorblind' } });
    expect(localStorage.getItem(THEME_VARIANT_KEY)).toBe('colorblind');
    await waitFor(() => expect(document.documentElement.dataset.variant).toBe('colorblind'));
    expect(document.documentElement.dataset.season).toBeUndefined();
  });

  it('applies and persists the standard variant', async () => {
    localStorage.setItem(THEME_VARIANT_KEY, 'seasonal');
    render(
      <FeatureFlagsProvider>
        <ThemeProvider>
          <ThemeVariantSelect />
        </ThemeProvider>
      </FeatureFlagsProvider>,
    );
    const select = await screen.findByRole('combobox', { name: 'theme variant' });
    fireEvent.change(select, { target: { value: 'default' } });
    expect(localStorage.getItem(THEME_VARIANT_KEY)).toBe('default');
    await waitFor(() => expect(document.documentElement.dataset.season).toBeUndefined());
    expect(document.documentElement.dataset.variant).toBeUndefined();
  });

  it('applies the calendar season for the seasonal variant', async () => {
    // Start from the standard opt-out so the switch to seasonal is observable.
    localStorage.setItem(THEME_VARIANT_KEY, 'default');
    render(
      <FeatureFlagsProvider>
        <ThemeProvider>
          <ThemeVariantSelect />
        </ThemeProvider>
      </FeatureFlagsProvider>,
    );
    const select = await screen.findByRole('combobox', { name: 'theme variant' });
    fireEvent.change(select, { target: { value: 'seasonal' } });
    const expected = seasonForMonth(new Date().getMonth());
    await waitFor(() => {
      if (expected) expect(document.documentElement.dataset.season).toBe(expected);
      else expect(document.documentElement.dataset.season).toBeUndefined();
    });
    expect(document.documentElement.dataset.variant).toBeUndefined();
  });

  it('keeps a stored seasonal choice applied while the flag is on', async () => {
    localStorage.setItem(THEME_VARIANT_KEY, 'seasonal');
    render(
      <FeatureFlagsProvider>
        <ThemeProvider>
          <ThemeVariantSelect />
        </ThemeProvider>
      </FeatureFlagsProvider>,
    );
    const select = await screen.findByRole('combobox', { name: 'theme variant' });
    expect((select as HTMLSelectElement).value).toBe('seasonal');
    await waitFor(() => expect(getPublicEvents).toHaveBeenCalled());
  });

  it('keeps the control at the 14px donor-text minimum (#80 D2)', async () => {
    render(
      <FeatureFlagsProvider>
        <ThemeProvider>
          <ThemeVariantSelect />
        </ThemeProvider>
      </FeatureFlagsProvider>,
    );
    // jsdom does not compute sizes: pin text-sm (14px) — text-xs belongs to
    // staff screens only (#80 D2).
    const select = await screen.findByRole('combobox', { name: 'theme variant' });
    expect(select).toHaveClass('text-sm');
    expect(select.closest('label')).toHaveClass('text-sm');
  });
});
