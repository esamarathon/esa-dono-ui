import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FeatureFlagsProvider } from '../../src/context/FeatureFlagsContext';
import { ThemeProvider } from '../../src/context/ThemeContext';
import ThemeVariantSelect from '../../src/components/ThemeVariantSelect';
import { THEME_VARIANT_KEY } from '../../src/lib/themeVariant';
import { seasonForMonth } from '../../src/lib/season';
import { getFeatureFlags } from '../../src/api/featureFlags';

vi.mock('../../src/api/featureFlags', () => ({ getFeatureFlags: vi.fn() }));

function renderWithFlags(seasonalThemes: boolean) {
  vi.mocked(getFeatureFlags).mockResolvedValue({
    auctions: false,
    feedback: false,
    'seasonal-themes': seasonalThemes,
  });
  return render(
    <FeatureFlagsProvider>
      <ThemeProvider>
        <ThemeVariantSelect />
      </ThemeProvider>
    </FeatureFlagsProvider>,
  );
}

describe('ThemeVariantSelect', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('offers exactly default, seasonal and colorblind', async () => {
    renderWithFlags(true);
    const select = await screen.findByRole('combobox', { name: 'theme variant' });
    expect(Array.from(select.querySelectorAll('option')).map((o) => o.value)).toEqual([
      'default',
      'seasonal',
      'colorblind',
    ]);
  });

  it('disables seasonal while the site-wide flag is off', async () => {
    renderWithFlags(false);
    const select = await screen.findByRole('combobox', { name: 'theme variant' });
    const seasonal = select.querySelector('option[value="seasonal"]') as HTMLOptionElement;
    expect(seasonal.disabled).toBe(true);
  });

  it('applies and persists the colourblind variant', async () => {
    renderWithFlags(false);
    const select = await screen.findByRole('combobox', { name: 'theme variant' });
    fireEvent.change(select, { target: { value: 'colorblind' } });
    expect(localStorage.getItem(THEME_VARIANT_KEY)).toBe('colorblind');
    await waitFor(() => expect(document.documentElement.dataset.variant).toBe('colorblind'));
    expect(document.documentElement.dataset.season).toBeUndefined();
  });

  it('applies the calendar season for the seasonal variant', async () => {
    renderWithFlags(true);
    const select = await screen.findByRole('combobox', { name: 'theme variant' });
    fireEvent.change(select, { target: { value: 'seasonal' } });
    const expected = seasonForMonth(new Date().getMonth());
    await waitFor(() => {
      if (expected) expect(document.documentElement.dataset.season).toBe(expected);
      else expect(document.documentElement.dataset.season).toBeUndefined();
    });
    expect(document.documentElement.dataset.variant).toBeUndefined();
  });

  it('falls back to default when a stored seasonal choice meets a disabled flag', async () => {
    localStorage.setItem(THEME_VARIANT_KEY, 'seasonal');
    renderWithFlags(false);
    await waitFor(() => expect(getFeatureFlags).toHaveBeenCalled());
    expect(document.documentElement.dataset.season).toBeUndefined();
    expect(document.documentElement.dataset.variant).toBeUndefined();
  });
});
