import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FeatureFlagsProvider } from '../../src/context/FeatureFlagsContext';
import { ThemeProvider } from '../../src/context/ThemeContext';
import SeasonSelect from '../../src/components/SeasonSelect';
import { SEASON_PREF_KEY } from '../../src/lib/season';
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
        <SeasonSelect />
      </ThemeProvider>
    </FeatureFlagsProvider>,
  );
}

describe('SeasonSelect', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('renders nothing while the site-wide seasonal-themes flag is disabled', async () => {
    const { container } = renderWithFlags(false);
    await waitFor(() => expect(getFeatureFlags).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    expect(document.documentElement.dataset.season).toBeUndefined();
  });

  it('offers auto, off, winter and summer and applies the chosen season', async () => {
    renderWithFlags(true);
    const select = await screen.findByRole('combobox', { name: 'seasonal theme' });
    expect(Array.from(select.querySelectorAll('option')).map((o) => o.value)).toEqual([
      'auto',
      'off',
      'winter',
      'summer',
    ]);

    fireEvent.change(select, { target: { value: 'winter' } });
    expect(localStorage.getItem(SEASON_PREF_KEY)).toBe('winter');
    expect(document.documentElement.dataset.season).toBe('winter');

    fireEvent.change(select, { target: { value: 'summer' } });
    expect(document.documentElement.dataset.season).toBe('summer');

    fireEvent.change(select, { target: { value: 'off' } });
    expect(localStorage.getItem(SEASON_PREF_KEY)).toBe('off');
    expect(document.documentElement.dataset.season).toBeUndefined();
  });
});
