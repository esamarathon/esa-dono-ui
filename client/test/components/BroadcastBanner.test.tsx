import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { CAMPAIGN_POLL_MS } from '../../src/config';

const client = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../src/api/client', () => ({ default: client }));

import BroadcastBanner from '../../src/components/BroadcastBanner';

/** The documented storage contract from #61: `localStorage['dono_banner_dismissed']`. */
const BANNER_DISMISS_KEY = 'dono_banner_dismissed';

const BANNER = {
  id: '1',
  message: 'notice',
  level: null,
  updated_at: '2026-01-02T03:04:05.000Z',
};

/** Render and flush the initial fetch (which runs outside any timer). */
async function renderBanner() {
  const utils = render(<BroadcastBanner />);
  await act(async () => {});
  return utils;
}

describe('BroadcastBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders nothing when there is no message', async () => {
    client.get.mockResolvedValue({
      data: { id: null, message: null, level: null, updated_at: null },
    });

    const { container } = render(<BroadcastBanner />);

    await waitFor(() => expect(client.get).toHaveBeenCalledWith('/banner'));
    expect(container).toBeEmptyDOMElement();
  });

  it('renders the original fixed style when level is null (non-breaking default, #68)', async () => {
    client.get.mockResolvedValue({ data: { message: 'hello donors', level: null } });

    render(<BroadcastBanner />);

    const banner = await screen.findByText('hello donors');
    // jsdom's computed style drops border shorthands containing var() (see
    // LEVEL_STYLES), so assert on the inline style attribute.
    expect(banner.getAttribute('style')).toContain('border-bottom: var(--banner-notice-border)');
  });

  it('renders INFO styling', async () => {
    client.get.mockResolvedValue({ data: { message: 'fyi', level: 'INFO' } });

    render(<BroadcastBanner />);

    const banner = await screen.findByText('fyi');
    expect(banner.getAttribute('style')).toContain('border-bottom: var(--banner-info-border)');
  });

  it('renders WARNING styling', async () => {
    client.get.mockResolvedValue({ data: { message: 'heads up', level: 'WARNING' } });

    render(<BroadcastBanner />);

    const banner = await screen.findByText('heads up');
    expect(banner.getAttribute('style')).toContain('border-bottom: var(--banner-warning-border)');
  });

  it('renders CRITICAL styling with more emphasis', async () => {
    client.get.mockResolvedValue({ data: { message: 'urgent!', level: 'CRITICAL' } });

    render(<BroadcastBanner />);

    const banner = await screen.findByText('urgent!');
    expect(banner.getAttribute('style')).toContain('border-bottom: var(--banner-critical-border)');
  });

  it('renders nothing when the fetch fails', async () => {
    client.get.mockRejectedValue(new Error('network error'));

    const { container } = render(<BroadcastBanner />);

    await waitFor(() => expect(client.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a new message after one poll interval (#61 propagation)', async () => {
    vi.useFakeTimers();
    client.get
      .mockResolvedValueOnce({ data: { ...BANNER, message: 'first', updated_at: 't1' } })
      .mockResolvedValueOnce({ data: { ...BANNER, message: 'second', updated_at: 't2' } });

    render(<BroadcastBanner />);
    await act(async () => {});
    expect(screen.getByText('first')).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(CAMPAIGN_POLL_MS);
    });

    expect(screen.getByText('second')).toBeInTheDocument();
    expect(client.get).toHaveBeenLastCalledWith('/banner');
  });

  it('dismissing hides the banner and remembers the version', async () => {
    client.get.mockResolvedValue({ data: BANNER });

    await renderBanner();
    expect(screen.getByText('notice')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /dismiss banner/i }));

    expect(screen.queryByText('notice')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(BANNER_DISMISS_KEY)).toBe(BANNER.updated_at);
  });

  it('stays hidden after a remount while the version is unchanged', async () => {
    window.localStorage.setItem(BANNER_DISMISS_KEY, BANNER.updated_at);
    client.get.mockResolvedValue({ data: BANNER });

    const { container } = await renderBanner();

    expect(container).toBeEmptyDOMElement();
  });

  it('shows again when the banner has a new updated_at', async () => {
    window.localStorage.setItem(BANNER_DISMISS_KEY, 'older-version');
    client.get.mockResolvedValue({ data: BANNER });

    await renderBanner();

    expect(screen.getByText('notice')).toBeInTheDocument();
  });

  it('does not crash when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage is blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage is blocked');
    });
    client.get.mockResolvedValue({ data: BANNER });

    await renderBanner();
    expect(screen.getByText('notice')).toBeInTheDocument();

    expect(() =>
      fireEvent.click(screen.getByRole('button', { name: /dismiss banner/i })),
    ).not.toThrow();
    expect(screen.queryByText('notice')).not.toBeInTheDocument();
  });
});
