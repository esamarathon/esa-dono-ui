import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '../../src/context/ThemeContext';
import ThemeSelect from '../../src/components/ThemeSelect';
import { THEME_MODE_KEY } from '../../src/lib/theme';

vi.mock('../../src/api/events', () => ({
  getPublicEvent: vi.fn(),
  getPublicEvents: vi.fn().mockResolvedValue([]),
}));

describe('ThemeSelect', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  function renderSelect() {
    return render(
      <ThemeProvider>
        <label>
          amount
          <input aria-label="amount" defaultValue="25" />
        </label>
        <ThemeSelect />
      </ThemeProvider>,
    );
  }

  it('offers system, light and dark and stores the selection', () => {
    renderSelect();
    const select = screen.getByRole('combobox', { name: 'color mode' });
    expect(Array.from(select.querySelectorAll('option')).map((o) => o.value)).toEqual([
      'system',
      'light',
      'dark',
    ]);

    fireEvent.change(select, { target: { value: 'light' } });
    expect(localStorage.getItem(THEME_MODE_KEY)).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    fireEvent.change(select, { target: { value: 'dark' } });
    expect(localStorage.getItem(THEME_MODE_KEY)).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('keeps in-progress form data when the theme changes', () => {
    localStorage.setItem('donation_draft_v1', JSON.stringify({ amountCents: 2500 }));
    renderSelect();
    const amount = screen.getByRole('textbox', { name: 'amount' }) as HTMLInputElement;

    fireEvent.change(amount, { target: { value: '40' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'color mode' }), {
      target: { value: 'light' },
    });

    // switching themes touches only data-theme + the mode key — never form
    // state or the donation draft (#198 acceptance criteria)
    expect(amount.value).toBe('40');
    expect(localStorage.getItem('donation_draft_v1')).toBe(JSON.stringify({ amountCents: 2500 }));
    expect(localStorage.getItem(THEME_MODE_KEY)).toBe('light');
  });
});
