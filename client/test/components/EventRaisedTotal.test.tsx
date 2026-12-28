import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import EventRaisedTotal from '../../src/components/EventRaisedTotal';

vi.mock('../../src/api/campaign', () => ({ getEventTotal: vi.fn() }));

import { getEventTotal } from '../../src/api/campaign';
import { EVENT_TOTAL_COIN_MS, EVENT_TOTAL_POLL_MS } from '../../src/config';

function renderTotal(props: Partial<Parameters<typeof EventRaisedTotal>[0]> = {}) {
  return render(<EventRaisedTotal eventSlug="esa-winter" {...props} />);
}

/** The visible figure; the screen-reader copy holds only the settled total. */
function visibleTotal() {
  return screen.getByText(/^\$/, { selector: '[aria-hidden="true"]' });
}

function liveTotal() {
  return document.querySelector('[aria-live="polite"]');
}

/** Fake timers incl. animation frames, so a count-up and the poll can be stepped. */
function fakeTime() {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'Date',
      'performance',
      'requestAnimationFrame',
      'cancelAnimationFrame',
    ],
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function setReducedMotion(reduce: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: reduce && query.includes('reduce'), media: query }),
  });
}

/** The tab's visibility (#581 decision 11), with the change event. */
async function setTabHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setReducedMotion(false);
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('EventRaisedTotal', () => {
  it("shows the Event's money total, with no flag to gate it (#581 decision 5)", async () => {
    vi.mocked(getEventTotal).mockResolvedValue(123456);
    renderTotal();
    await waitFor(() => expect(visibleTotal()).toHaveTextContent('$1234.56'));
    expect(liveTotal()).toHaveTextContent('$1234.56');
    expect(screen.getByText(/Raised so far/)).toBeInTheDocument();
    expect(getEventTotal).toHaveBeenCalledWith('esa-winter');
    // the first figure shows at once, without the coin
    expect(screen.queryByTestId('event-total-gain')).not.toBeInTheDocument();
  });

  it('renders the bold nav figure alone for the navbar (variant="nav")', async () => {
    vi.mocked(getEventTotal).mockResolvedValue(123456);
    renderTotal({ variant: 'nav' });
    await waitFor(() => expect(visibleTotal()).toHaveTextContent('$1234.56'));
    expect(screen.queryByText(/Raised so far/)).not.toBeInTheDocument();
  });

  it('shrinks the nav figure when compact, and draws the gain over the figure', async () => {
    fakeTime();
    vi.mocked(getEventTotal).mockResolvedValueOnce(100000).mockResolvedValue(150000);
    const { container } = renderTotal({ variant: 'nav', compact: true });
    await advance(0);
    // Much smaller than the top-of-page figure: the scrolled-to phone navbar.
    expect(container.querySelector('.font-display')).toHaveClass('text-base');

    await advance(EVENT_TOTAL_POLL_MS);
    // Drawn over the total amount, then it floats away from there — never
    // popped up from above the figure, which the sticky row pins at the top
    // of a phone screen where the gain would leave the screen at once.
    expect(screen.getByTestId('event-total-gain').className).toContain('inset-0');
  });

  it('stays hidden when the total cannot be read', async () => {
    vi.mocked(getEventTotal).mockRejectedValue(new Error('down'));
    renderTotal();
    await waitFor(() => expect(getEventTotal).toHaveBeenCalled());
    expect(screen.queryByText(/Raised so far/)).not.toBeInTheDocument();
  });

  it('counts up to a higher total with the coin and gain, then settles', async () => {
    fakeTime();
    vi.mocked(getEventTotal).mockResolvedValueOnce(100000).mockResolvedValue(150000);
    renderTotal();
    await advance(0);
    expect(visibleTotal()).toHaveTextContent('$1000.00');

    await advance(EVENT_TOTAL_POLL_MS);
    // the screen-reader copy jumps straight to the new total
    expect(liveTotal()).toHaveTextContent('$1500.00');
    expect(screen.getByTestId('event-total-gain')).toHaveTextContent('+$500.00');

    await advance(300);
    const midway = Number(visibleTotal().textContent!.replace('$', ''));
    expect(midway).toBeGreaterThan(1000);
    expect(midway).toBeLessThan(1500);

    await advance(EVENT_TOTAL_COIN_MS);
    expect(visibleTotal()).toHaveTextContent('$1500.00');
    expect(screen.queryByTestId('event-total-gain')).not.toBeInTheDocument();
  });

  it('drops to a lower total at once, without the coin', async () => {
    fakeTime();
    vi.mocked(getEventTotal).mockResolvedValueOnce(150000).mockResolvedValue(100000);
    renderTotal();
    await advance(0);
    await advance(EVENT_TOTAL_POLL_MS);
    expect(visibleTotal()).toHaveTextContent('$1000.00');
    expect(screen.queryByTestId('event-total-gain')).not.toBeInTheDocument();
  });

  it('skips the count-up and coin under prefers-reduced-motion', async () => {
    fakeTime();
    setReducedMotion(true);
    vi.mocked(getEventTotal).mockResolvedValueOnce(100000).mockResolvedValue(150000);
    renderTotal();
    await advance(0);
    await advance(EVENT_TOTAL_POLL_MS);
    expect(visibleTotal()).toHaveTextContent('$1500.00');
    expect(screen.queryByTestId('event-total-gain')).not.toBeInTheDocument();
  });

  it('keeps the total in the accessible name but never announces it with announce={false}', async () => {
    vi.mocked(getEventTotal).mockResolvedValue(123456);
    render(
      <button>
        <EventRaisedTotal eventSlug="esa-winter" announce={false} />
      </button>,
    );
    expect(await screen.findByRole('button', { name: /Raised so far: \$1234\.56/ })).toBeVisible();
    expect(liveTotal()).toBeNull();
  });

  it('sends no requests while the tab is hidden and reads fresh when it is shown (decision 11)', async () => {
    fakeTime();
    vi.mocked(getEventTotal).mockResolvedValue(123456);
    await setTabHidden(true);
    renderTotal();
    await advance(0);
    await advance(EVENT_TOTAL_POLL_MS * 2);
    expect(getEventTotal).not.toHaveBeenCalled();

    await setTabHidden(false);
    await advance(0);
    expect(getEventTotal).toHaveBeenCalledTimes(1);
    expect(visibleTotal()).toHaveTextContent('$1234.56');

    // Hidden again: the running poll sends nothing.
    await setTabHidden(true);
    await advance(EVENT_TOTAL_POLL_MS * 2);
    expect(getEventTotal).toHaveBeenCalledTimes(1);

    // Shown again: one fresh read at once.
    await setTabHidden(false);
    await advance(0);
    expect(getEventTotal).toHaveBeenCalledTimes(2);
  });
});
