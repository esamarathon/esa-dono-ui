import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { DraftPledgeProvider as CartProvider } from '../../src/context/DraftPledgeContext';
import NavbarTotal from '../../src/components/NavbarTotal';
import { setReceiptEvent } from '../../src/lib/navbarEvent';
import type { PublicEvent } from '../../src/types';

vi.mock('../../src/api/rewards', () => ({ getRewards: vi.fn() }));
vi.mock('../../src/api/polls', () => ({ getPolls: vi.fn() }));
vi.mock('../../src/api/targets', () => ({ getTargets: vi.fn() }));
vi.mock('../../src/api/channels', () => ({ getChannels: vi.fn() }));
vi.mock('../../src/api/events', () => ({ getPublicEvent: vi.fn(), getPublicEvents: vi.fn() }));
vi.mock('../../src/api/campaign', () => ({ getEventTotal: vi.fn() }));
vi.mock('../../src/api/pledge', () => ({
  createPledge: vi.fn(),
  getPledge: vi.fn(),
  reconcilePledge: vi.fn(),
  cancelPledge: vi.fn(),
  continuePledge: vi.fn(),
  getDefaultTargetPreview: vi.fn(),
}));
vi.mock('../../src/api/donor', () => ({
  getDonor: vi.fn(),
  getSession: vi.fn().mockResolvedValue({ authenticated: false }),
}));

import { getRewards } from '../../src/api/rewards';
import { getPolls } from '../../src/api/polls';
import { getTargets } from '../../src/api/targets';
import { getChannels } from '../../src/api/channels';
import { getPublicEvents } from '../../src/api/events';
import { getEventTotal } from '../../src/api/campaign';
import { reconcilePledge } from '../../src/api/pledge';

const channel = { id: 'c1', name: 'Main', slug: 'main', event_id: 'e1', is_active: true };
const marathon: PublicEvent = {
  id: 'e1',
  name: 'Marathon',
  slug: 'marathon',
  primary_channel_id: 'c1',
  theme: null,
  channels: [channel],
};
const winter: PublicEvent = {
  id: 'e2',
  name: 'Winter Blast',
  slug: 'winter',
  primary_channel_id: 'c3',
  theme: null,
  channels: [
    { id: 'c3', name: 'One', slug: 'one', event_id: 'e2', is_active: true },
    { id: 'c4', name: 'Two', slug: 'two', event_id: 'e2', is_active: true },
  ],
};
const side: PublicEvent = {
  id: 'e3',
  name: 'Side Event',
  slug: 'side',
  primary_channel_id: 'c5',
  theme: null,
  channels: [{ id: 'c5', name: 'Side', slug: 'side', event_id: 'e3', is_active: true }],
};
/** Open targets on the draft's Channel, so the draft repair keeps its picks. */
const targets = ['t1', 't2'].map((id) => ({
  id,
  title: `Target ${id}`,
  current_cents: 0,
  target_cents: 5000,
  is_active: true,
  channel_id: 'c1',
  event_id: 'e1',
}));

const TOTALS: Record<string, number> = { marathon: 100000, winter: 250000, side: 400000 };

function mockTotals() {
  vi.mocked(getEventTotal).mockImplementation((slug) => Promise.resolve(TOTALS[slug] ?? 123456));
}

/** A saved draft pledge in the browser draft store (#467). */
function seedDraft(overrides: Record<string, unknown> = {}) {
  localStorage.setItem(
    'donation_draft_v1',
    JSON.stringify({
      id: 'nav-total-draft',
      updatedAt: Date.now(),
      amountCents: 2500,
      selections: [],
      channelId: 'c1',
      eventSlug: 'marathon',
      path: '/donate/marathon/main',
      comment: '',
      displayName: '',
      lastStep: 'donate',
      tab: 'polls',
      pendingToken: null,
      autoOptOut: { poll: false, target: false },
      ...overrides,
    }),
  );
}

function readDraft() {
  return JSON.parse(localStorage.getItem('donation_draft_v1')!) as {
    amountCents: number;
    selections: unknown[];
  };
}

/** The visible figures; the screen-reader copy holds only the settled totals. */
function visibleTotals() {
  return screen
    .queryAllByText(/^\$/, { selector: '[aria-hidden="true"]' })
    .map((node) => node.textContent);
}

function renderTotal(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <CartProvider>
        <Routes>
          <Route path="*" element={<NavbarTotal />} />
        </Routes>
      </CartProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  setReceiptEvent(null);
  mockTotals();
  vi.mocked(getRewards).mockResolvedValue([]);
  vi.mocked(getPolls).mockResolvedValue([]);
  vi.mocked(getTargets).mockResolvedValue(targets);
  vi.mocked(getChannels).mockResolvedValue([channel, ...winter.channels, ...side.channels]);
  // A pending pledge's payment check never settles in these tests.
  vi.mocked(reconcilePledge).mockReturnValue(new Promise(() => {}));
  vi.mocked(getPublicEvents).mockResolvedValue([]);
});

describe('NavbarTotal', () => {
  it.each(['/', '/help', '/wallet'])(
    'shows the only active Event with its own total on every donor page (%s)',
    async (entry) => {
      vi.mocked(getPublicEvents).mockResolvedValue([marathon]);
      renderTotal(entry);
      expect(await screen.findByText('Marathon')).toBeVisible();
      expect(screen.getByText('raised at')).toBeVisible();
      expect(
        await screen.findByText('$1000.00', { selector: '[aria-hidden="true"]' }),
      ).toBeVisible();
      expect(visibleTotals()).toEqual(['$1000.00']);
      expect(getEventTotal).toHaveBeenCalledWith('marathon');
    },
  );

  it('names the Event in the URL before the tab choice and the draft (decision 2)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([marathon, winter]);
    sessionStorage.setItem('donation_event_v1', winter.id);
    seedDraft();
    renderTotal('/donate/marathon/main');
    expect(await screen.findByText('Marathon')).toBeVisible();
    expect(screen.queryByText('Winter Blast')).not.toBeInTheDocument();
    await waitFor(() => expect(getEventTotal).toHaveBeenCalledWith('marathon'));
  });

  it('names the Event chosen in this tab before the donation in progress (decision 2)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([marathon, winter]);
    sessionStorage.setItem('donation_event_v1', winter.id);
    seedDraft();
    renderTotal('/help');
    expect(await screen.findByText('Winter Blast')).toBeVisible();
    expect(screen.queryByText('Marathon')).not.toBeInTheDocument();
    await waitFor(() => expect(getEventTotal).toHaveBeenCalledWith('winter'));
  });

  it('names the Event of the donation in progress when none is chosen (decision 2)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([marathon, winter]);
    seedDraft();
    renderTotal('/help');
    expect(await screen.findByText('Marathon')).toBeVisible();
    await waitFor(() => expect(getEventTotal).toHaveBeenCalledWith('marathon'));
  });

  it('shows no total with no active Event (decision 6)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([]);
    renderTotal('/help');
    await waitFor(() => expect(getPublicEvents).toHaveBeenCalled());
    expect(visibleTotals()).toEqual([]);
    expect(screen.queryByText(/raised at/)).not.toBeInTheDocument();
    expect(getEventTotal).not.toHaveBeenCalled();
  });

  it('shows the first two of three active Events with their own totals and the rest in a "+N" menu (decisions 3 and 8)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([marathon, winter, side]);
    renderTotal('/help');
    expect(await screen.findByText('Marathon')).toBeVisible();
    expect(screen.getByText('Winter Blast')).toBeVisible();
    // each total its own figure — never added together
    await waitFor(() => expect(visibleTotals().sort()).toEqual(['$1000.00', '$2500.00']));
    expect(screen.queryByText('$7500.00')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All 3 events' }));
    const menu = screen.getByRole('button', { name: /Side Event/ }).closest('div')!;
    expect(within(menu).getByText('Side Event')).toBeVisible();
    expect(
      await within(menu).findByText('$4000.00', { selector: '[aria-hidden="true"]' }),
    ).toBeVisible();
  });

  it('chooses an Event when one of the two is pressed, and then shows only it (decision 8)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([marathon, winter, side]);
    renderTotal('/help');
    fireEvent.click(await screen.findByRole('button', { name: /Marathon/ }));
    await waitFor(() => expect(sessionStorage.getItem('donation_event_v1')).toBe('e1'));
    expect(await screen.findByText('Marathon')).toBeVisible();
    expect(screen.queryByText('Winter Blast')).not.toBeInTheDocument();
  });

  it('shows the receipt Event on a receipt, even with no active Event (decisions 4 and 6)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([]);
    renderTotal('/pledge/tok');
    await waitFor(() => expect(getPublicEvents).toHaveBeenCalled());
    expect(visibleTotals()).toEqual([]);

    act(() => setReceiptEvent({ name: 'Old Event', slug: 'old-event' }));
    expect(await screen.findByText('Old Event')).toBeVisible();
    await waitFor(() => expect(getEventTotal).toHaveBeenCalledWith('old-event'));
    // a receipt's own Event is never switchable
    expect(screen.queryByRole('button', { name: /Change event/ })).not.toBeInTheDocument();
  });

  it('shows the receipt Event over another active Event (decision 4)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([marathon]);
    renderTotal('/pledge/tok');
    act(() => setReceiptEvent({ name: 'Old Event', slug: 'old-event' }));
    expect(await screen.findByText('Old Event')).toBeVisible();
    expect(screen.queryByText('Marathon')).not.toBeInTheDocument();
    await waitFor(() => expect(getEventTotal).toHaveBeenCalledWith('old-event'));
  });

  it('offers the navbar switch only outside the donate flow (decision 9)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([marathon, winter]);
    sessionStorage.setItem('donation_event_v1', marathon.id);
    const help = renderTotal('/help');
    expect(await screen.findByRole('button', { name: /Change event/ })).toBeVisible();
    help.unmount();

    renderTotal('/donate/marathon/main');
    expect(await screen.findByText('Marathon')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Change event/ })).not.toBeInTheDocument();
  });

  it('warns before dropping picks on a switch, then drops them and keeps the amount (decision 9)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([marathon, winter]);
    sessionStorage.setItem('donation_event_v1', marathon.id);
    seedDraft({
      selections: [
        { kind: 'TARGET', target_id: 't1', amount_cents: 500, insertion_order: 0 },
        { kind: 'TARGET', target_id: 't2', amount_cents: 700, insertion_order: 1 },
      ],
    });
    renderTotal('/help');
    fireEvent.click(await screen.findByRole('button', { name: /Change event/ }));
    fireEvent.click(screen.getByRole('button', { name: /Winter Blast/ }));
    // warned first: nothing dropped yet
    expect(
      screen.getByText(
        'Switching to Winter Blast removes your picks from Marathon. Your donation amount stays.',
      ),
    ).toBeVisible();
    expect(readDraft().selections).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Switch & clear those picks' }));
    await waitFor(() => expect(sessionStorage.getItem('donation_event_v1')).toBe('e2'));
    await waitFor(() => expect(readDraft().selections).toHaveLength(0));
    // the amount is kept
    expect(readDraft().amountCents).toBe(2500);
    expect(await screen.findByText('Winter Blast')).toBeVisible();
  });

  it('is locked while a payment is pending (decision 9)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([marathon, winter]);
    sessionStorage.setItem('donation_event_v1', marathon.id);
    seedDraft({ pendingToken: 'pledge-token' });
    renderTotal('/help');
    expect(await screen.findByText('Marathon')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Change event/ })).not.toBeInTheDocument();
  });

  it('reads the money total, never an incentive or draft total (money invariants)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([marathon]);
    seedDraft({
      amountCents: 99900,
      selections: [{ kind: 'TARGET', target_id: 't1', amount_cents: 99900, insertion_order: 0 }],
    });
    renderTotal('/wallet');
    // The figure is the money total of the Event from the campaign read —
    // never the draft amount or an incentive sum ($999.00 here).
    expect(await screen.findByText('Marathon')).toBeVisible();
    await waitFor(() => expect(visibleTotals()).toEqual(['$1000.00']));
    expect(screen.queryByText('$999.00')).not.toBeInTheDocument();
  });

  it('shrinks the total while the sticky row is pinned at the top of a phone screen', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([marathon]);
    renderTotal('/help');
    const amount = await screen.findByText('$1000.00', { selector: '[aria-hidden="true"]' });
    const figure = amount.closest('.font-display')!;
    // jsdom lays nothing out: the row's window top reads 0 — the pinned state.
    expect(figure).toHaveClass('text-base');
    expect(screen.getByText('raised at').parentElement).toHaveClass('text-xs');

    // Scrolled back under the links row: the top-of-page sizes return.
    vi.spyOn(screen.getByTestId('nav-total'), 'getBoundingClientRect').mockReturnValue({
      top: 56,
    } as DOMRect);
    await act(async () => {
      window.dispatchEvent(new Event('scroll'));
    });
    expect(figure).toHaveClass('text-2xl');
    expect(screen.getByText('raised at').parentElement).toHaveClass('text-sm');
  });
});
