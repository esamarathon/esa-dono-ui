import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ThemeProvider, useTheme } from '../../src/context/ThemeContext';
import { THEME_MODE_KEY } from '../../src/lib/theme';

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
