import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { planPledge } from '@dono/shared';
import type { DraftPledge } from '../../src/context/DraftPledgeContext';
import type { LookupResult, Pledge, PledgeResult, PublicEvent, Reward } from '../../src/types';
import Navbar from '../../src/components/Navbar';
import PledgeReturn from '../../src/pages/PledgeReturn';
import {
  MemoryRouter,
  Routes,
  Route,
  useLocation,
  useNavigate,
  useNavigationType,
} from 'react-router-dom';
import { DonateEntry } from '../../src/pages/DonateFlow';
import { DraftPledgeProvider as CartProvider } from '../../src/context/DraftPledgeContext';
import { FeatureFlagsProvider } from '../../src/context/FeatureFlagsContext';

vi.mock('../../src/api/rewards', () => ({ getRewards: vi.fn() }));
vi.mock('../../src/api/polls', () => ({ getPolls: vi.fn() }));
vi.mock('../../src/api/targets', () => ({ getTargets: vi.fn() }));
vi.mock('../../src/api/channels', () => ({ getChannels: vi.fn() }));
vi.mock('../../src/api/events', () => ({ getPublicEvent: vi.fn(), getPublicEvents: vi.fn() }));
vi.mock('../../src/api/lookup', () => ({ lookupOwningEvent: vi.fn() }));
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
vi.mock('../../src/api/featureFlags', () => ({ getFeatureFlags: vi.fn().mockResolvedValue({}) }));
vi.mock('../../src/api/campaign', () => ({ getEventTotal: vi.fn() }));
import { getRewards } from '../../src/api/rewards';
import { getPolls } from '../../src/api/polls';
import { getTargets } from '../../src/api/targets';
import { getChannels } from '../../src/api/channels';
import {
  getDefaultTargetPreview,
  createPledge,
  reconcilePledge,
  cancelPledge,
  continuePledge,
  getPledge,
} from '../../src/api/pledge';
import { getDonor } from '../../src/api/donor';
import { getPublicEvent, getPublicEvents } from '../../src/api/events';
import { lookupOwningEvent } from '../../src/api/lookup';
import { getFeatureFlags } from '../../src/api/featureFlags';
import { getEventTotal } from '../../src/api/campaign';
import { INCENTIVES_POLL_MS } from '../../src/config';

/** Renders the current URL so tests can assert redirects (#400), and the
 *  navigation type so a Stream pick can be asserted as `replace` (#574). */
function LocationProbe() {
  const location = useLocation();
  return (
    <div data-testid="location" data-nav={useNavigationType()}>
      {`${location.pathname}${location.search}`}
    </div>
  );
}

/** Browser history controls, so a test can walk the steps like Back and
 *  Forward do (#576). */
function HistoryProbe() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate(-1)}>history back</button>
      <button onClick={() => navigate(1)}>history forward</button>
    </>
  );
}

function renderAt(path = '/donate?channel=c1') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CartProvider>
        <Navbar />
        <LocationProbe />
        <HistoryProbe />
        <Routes>
          <Route path="/" element={<DonateEntry />} />
          <Route path="/donate/:eventSlug?/:channelSlug?" element={<DonateEntry />} />
          <Route path="/pledge/:token" element={<PledgeReturn />} />
          <Route path="/wallet" element={<div>Wallet page</div>} />
          <Route path="/rewards" element={<DonateEntry tab="rewards" />} />
          <Route path="/polls" element={<DonateEntry tab="polls" />} />
          <Route path="/targets" element={<DonateEntry tab="targets" />} />
        </Routes>
      </CartProvider>
    </MemoryRouter>,
  );
}

/** The window's width class; the test DOM is 1024px wide unless a test says so. */
function viewport(desktop: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: desktop && query === '(min-width: 1024px)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}
/** The "Choose a stream" text, with "above" where the picker is in the header. */
const PICK_A_STREAM = /^Pick a stream (above )?to see its polls, targets and rewards\.$/;
const stored = () => JSON.parse(localStorage.getItem('donation_draft_v1')!) as DraftPledge;

const reward: Reward = {
  event_id: 'e1',
  id: 'r1',
  title: 'Digital Reward',
  type: 'DIGITAL',
  cost_cents: 500,
  quantity_total: 5,
  quantity_claimed: 0,
  channel_id: null,
  is_active: true,
  image_url: '/reward.png',
};
const channel = { id: 'c1', name: 'Main', slug: 'main', event_id: 'e1', is_active: true };
const publicEvent: PublicEvent = {
  id: 'e1',
  name: 'Marathon',
  slug: 'marathon',
  primary_channel_id: 'c1',
  theme: null,
  channels: [channel],
};
const winterEvent: PublicEvent = {
  id: 'e2',
  name: 'Winter Blast',
  slug: 'winter-blast',
  primary_channel_id: 'c3',
  theme: 'winter',
  channels: [{ ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' }],
};
/** Owning-Event answers of the stale-link resolver, by target id (#400). */
const owningEvents: Record<string, LookupResult['event']> = {
  c1: { id: 'e1', name: 'Marathon', slug: 'marathon', is_active: true },
  r1: { id: 'e1', name: 'Marathon', slug: 'marathon', is_active: true },
  rv: { id: 'e1', name: 'Marathon', slug: 'marathon', is_active: true },
  p1: { id: 'e1', name: 'Marathon', slug: 'marathon', is_active: true },
  g1: { id: 'e1', name: 'Marathon', slug: 'marathon', is_active: true },
};
const variantReward: Reward = {
  ...reward,
  id: 'rv',
  title: 'T-shirt',
  variants: [
    {
      id: 'v-large',
      options: '{"size":"Large"}',
      options_key: 'size=Large',
      quantity_total: null,
      quantity_claimed: 0,
      is_active: true,
    },
    {
      id: 'v-small',
      options: '{"size":"Small"}',
      options_key: 'size=Small',
      quantity_total: null,
      quantity_claimed: 0,
      is_active: true,
    },
  ],
};
/** The pool each tab meters; the merged switch is labelled with the pool (#517). */
const tabLabel = {
  rewards: 'Rewards',
  polls: 'Polls',
  targets: 'Targets',
} as const;
function saved(overrides: Readonly<Partial<DraftPledge>> = {}): DraftPledge {
  return {
    id: 'draft-one',
    updatedAt: Date.now(),
    amountCents: 1000,
    selections: [],
    channelId: 'c1',
    path: '/donate/marathon/main',
    eventSlug: 'marathon',
    comment: '',
    displayName: '',
    lastStep: 'review',
    tab: 'rewards',
    pendingToken: null,
    autoOptOut: { poll: false, target: false },
    ...overrides,
  };
}
function save(d: DraftPledge) {
  localStorage.setItem('donation_draft_v1', JSON.stringify(d));
}
function payment(overrides: Readonly<Partial<PledgeResult>> = {}): PledgeResult {
  return {
    format: 'POOLED',
    draft_id: 'draft-one',
    pledge_token: 'pending-one',
    status: 'OPEN',
    payment_state: 'OPEN',
    can_continue: false,
    can_edit: false,
    read_only: true,
    has_checkout: true,
    donate_url: null,
    admin_review_required: false,
    expires_at: '2000-01-01',
    items: [],
    comment: 'Server message',
    display_name: 'Server name',
    channel_id: 'c1',
    channel_name: null,
    event_name: null,
    event_slug: null,
    pledge_amount_cents: 2500,
    wallet_applied_cents: 0,
    new_money_cents: 2500,
    requires_shipping: false,
    checkout_error: null,
    plan: planPledge({ pledge_amount_cents: 2500, selections: [], available_wallet_cents: null }),
    ...overrides,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function externalDraft(d: DraftPledge | null) {
  if (d) save(d);
  else localStorage.removeItem('donation_draft_v1');
  fireEvent(
    window,
    new StorageEvent('storage', {
      key: 'donation_draft_v1',
      newValue: d ? JSON.stringify(d) : null,
      storageArea: localStorage,
    }),
  );
}
async function choose(amount = '$10') {
  fireEvent.click(await screen.findByRole('button', { name: amount }));
  await screen.findByRole('button', { name: /^Rewards\s*\$/ });
}

/** The bottom bar's one main button (#576 decision 6): "Skip incentives" until
 *  something is picked, then "Review". */
function mainButton() {
  return screen.getByRole('button', { name: /^(Skip incentives|Review)/ });
}

/** The review is on screen and its history entry is pushed: from here Back
 *  leads to the donate step. */
async function reviewEntered() {
  await screen.findByRole('heading', { name: 'Review' });
  await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-nav', 'PUSH'));
}

/** The review's pay button: one copy in the payment card and one in the fixed
 *  bottom bar below 1024px (#576 decisions 8–9) — same action, so tests take
 *  the first. */
function payButton(): HTMLElement {
  return screen.getAllByRole('button', { name: /confirm & donate|checking review/i })[0]!;
}
async function findPayButton(): Promise<HTMLElement> {
  return (await screen.findAllByRole('button', { name: /confirm & donate|checking review/i }))[0]!;
}
/**
 * The merged category switch: one button per pool that both selects the
 * category and reports that pool's usage (#517). Its accessible name carries
 * the amounts, so the state stays textual — and never the word "Pool" (#575).
 * The name matcher is whitespace-tolerant because the label and amount spans
 * are separate text runs: jsdom 31 computes "Rewards$0 / $5", jsdom 24
 * inserted a word separator at every element boundary, and browsers render
 * "Rewards $0".
 */
function poolTab(pool: 'Rewards' | 'Polls' | 'Targets') {
  return screen.getByRole('button', { name: new RegExp(`^${pool}\\s*\\$`) });
}

/**
 * Whitespace-tolerant matcher for a pool switch's full accessible name. The
 * label and amount spans are separate text runs, so jsdom versions and
 * browsers disagree about where word separators land ("Rewards $2"
 * vs "Rewards$2 / $5") (#517).
 */
function poolName(name: string) {
  return new RegExp(
    `^${name
      .split(' ')
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s*')}$`,
  );
}

describe('amount-first donate through the routed flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('last_donor_email', 'donor@example.com');
    sessionStorage.clear();
    vi.mocked(getRewards).mockResolvedValue([]);
    vi.mocked(getPolls).mockResolvedValue([]);
    vi.mocked(getTargets).mockResolvedValue([]);
    vi.mocked(getChannels).mockResolvedValue([
      { id: 'c1', name: 'Main', slug: 'main', event_id: 'e1', is_active: true },
    ]);
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent]);
    // Slug-aware so a pinned URL resolves to its own Event after a pick
    // navigates there (#399/#400).
    vi.mocked(getPublicEvent).mockImplementation((slug) =>
      slug === winterEvent.slug ? Promise.resolve(winterEvent) : Promise.resolve(publicEvent),
    );
    vi.mocked(lookupOwningEvent).mockImplementation((kind, id) => {
      const event = owningEvents[id];
      return event ? Promise.resolve({ kind, id, event }) : Promise.reject(new Error('Not found'));
    });
    vi.mocked(getDefaultTargetPreview).mockResolvedValue({ target: null, chain: [] });
    // The always-on Event total (#581) reads the campaign on every picker card.
    vi.mocked(getEventTotal).mockResolvedValue(0);
    vi.mocked(reconcilePledge).mockReset();
    vi.mocked(cancelPledge).mockReset();
    vi.mocked(createPledge).mockReset();
    vi.mocked(continuePledge).mockReset();
    vi.mocked(getPledge).mockReset();
    vi.mocked(getDonor).mockRejectedValue(new Error('No session'));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refreshes the Channel picker when entering donate after a Channel opens', async () => {
    vi.mocked(getChannels)
      .mockResolvedValueOnce([channel])
      .mockResolvedValue([channel, { ...channel, id: 'c2', name: 'New Channel', slug: 'new' }]);
    renderAt('/');
    await waitFor(() => expect(getChannels).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('link', { name: 'donate' }));
    expect(await screen.findByRole('button', { name: 'Stream 2' })).toBeInTheDocument();
  });

  it('shows one closed state with no donation controls at 0 active Events (#399)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([]);
    renderAt('/donate');
    expect(
      await screen.findByText('No event is open for donations right now.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Incentive categories' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Stream \d+$/ })).not.toBeInTheDocument();
    expect(screen.queryByText(PICK_A_STREAM)).not.toBeInTheDocument();
  });

  it('enters the flow bound to the only active Event, naming it in the header (#399)', async () => {
    renderAt('/donate');
    expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /choose an event/i })).not.toBeInTheDocument();
    // One Stream is selected automatically, so its picker is hidden (#576 decision 2).
    expect(screen.queryByRole('button', { name: 'Stream 1' })).not.toBeInTheDocument();
    expect(mainButton()).toBeInTheDocument();
  });

  it('auto-selects the only Stream of the bound Event at the /donate entry', async () => {
    renderAt('/donate');
    expect(
      await screen.findByRole('button', { name: /^(Skip incentives|Review)/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(PICK_A_STREAM)).not.toBeInTheDocument();
    await waitFor(() => {
      const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
      expect(draft.channelId).toBe('c1');
    });
  });

  it('keeps the Stream choice at the /donate entry with 2+ Streams', async () => {
    const twoChannels = [channel, { ...channel, id: 'c2', name: 'Side', slug: 'side' }];
    vi.mocked(getChannels).mockResolvedValue(twoChannels);
    vi.mocked(getPublicEvents).mockResolvedValue([{ ...publicEvent, channels: twoChannels }]);
    renderAt('/donate');
    expect(await screen.findByText(PICK_A_STREAM)).toBeInTheDocument();
    // No Stream chosen: no review action (#576 decision 14).
    expect(
      screen.queryByRole('button', { name: /^(Skip incentives|Review)/ }),
    ).not.toBeInTheDocument();
  });

  it('hides the incentives until a Stream is chosen, then shows them at once (#576 decision 14)', async () => {
    const twoChannels = [channel, { ...channel, id: 'c2', name: 'Side', slug: 'side' }];
    vi.mocked(getChannels).mockResolvedValue(twoChannels);
    vi.mocked(getPublicEvents).mockResolvedValue([{ ...publicEvent, channels: twoChannels }]);
    vi.mocked(getPublicEvent).mockResolvedValue({ ...publicEvent, channels: twoChannels });
    renderAt('/donate');
    await screen.findByText(PICK_A_STREAM);
    // The amount row stays, inactive; the incentives wait for the Stream pick.
    expect(screen.getByRole('spinbutton', { name: 'Other amount ($)' })).toBeDisabled();
    expect(screen.queryByRole('group', { name: 'Incentive categories' })).not.toBeInTheDocument();
    expect(screen.queryByText('No rewards available.')).not.toBeInTheDocument();
    // The main button reads "Choose a stream" and never reaches review.
    fireEvent.click(screen.getByRole('button', { name: 'Choose a stream' }));
    expect(screen.getByRole('button', { name: 'Stream 1' })).toHaveFocus();
    expect(screen.queryByRole('heading', { name: 'Review' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Stream 2' }));

    expect(await screen.findByText('No rewards available.')).toBeInTheDocument();
  });

  it('points at the Streams before the amount, and at the amount once one is picked', async () => {
    const twoChannels = [channel, { ...channel, id: 'c2', name: 'Side', slug: 'side' }];
    vi.mocked(getChannels).mockResolvedValue(twoChannels);
    vi.mocked(getPublicEvents).mockResolvedValue([{ ...publicEvent, channels: twoChannels }]);
    vi.mocked(getPublicEvent).mockResolvedValue({ ...publicEvent, channels: twoChannels });
    save(saved({ channelId: null, amountCents: 2500, lastStep: 'donate' }));
    viewport(false);
    renderAt('/donate');

    expect(await screen.findByRole('heading', { name: 'Choose a stream' })).toBeInTheDocument();
    const amounts = screen.getByRole('group', { name: 'Donation amount' });
    expect(amounts).toHaveAccessibleDescription(
      'Pick a stream above to see its polls, targets and rewards.',
    );
    for (const name of ['$5', '$10', '$25', '$50'])
      expect(within(amounts).getByRole('button', { name })).toBeDisabled();
    expect(within(amounts).getByRole('spinbutton')).toBeDisabled();
    // The saved amount stays marked, in purple: gold is for the Streams.
    const preset = within(amounts).getByRole('button', { name: '$25' });
    expect(preset).toHaveAttribute('aria-pressed', 'true');
    expect(preset).toHaveClass('btrl-button-purple');
    const total = within(screen.getByTestId('donate-bottom-bar')).getByText('$25.00');
    expect(total).toHaveClass('opacity-50');
    for (const name of ['Stream 1', 'Stream 2'])
      expect(screen.getByRole('button', { name }).style.borderColor).toBe('var(--accent)');

    fireEvent.click(screen.getByRole('button', { name: 'Stream 2' }));

    await waitFor(() => expect(preset).toBeEnabled());
    expect(within(amounts).getByRole('spinbutton')).toBeEnabled();
    expect(preset).toHaveAttribute('aria-pressed', 'true');
    expect(total).toHaveTextContent('$25.00');
    expect(total).not.toHaveClass('opacity-50');
    expect(amounts).not.toHaveAccessibleDescription();
    expect(screen.queryByRole('heading', { name: 'Choose a stream' })).toBeNull();
    for (const name of ['Stream 1', 'Stream 2'])
      expect(screen.getByRole('button', { name }).style.borderColor).toBe('transparent');
    expect(stored().amountCents).toBe(2500);
  });

  it('shows the amount at once when the Event has one Stream (#574)', async () => {
    renderAt('/donate');
    expect(await screen.findByRole('spinbutton', { name: 'Other amount ($)' })).toBeInTheDocument();
  });

  it('pins the URL when the only Stream is auto-selected, with no click (#574)', async () => {
    // Bare /donate names no Event, so it is no link the donor can copy: even
    // the no-click selection of the only Stream must leave the share link in
    // the address bar. A link-driven selection keeps the URL its link pinned
    // (#400) — the legacy reward-link test guards that.
    renderAt('/donate');
    expect(await screen.findByRole('spinbutton', { name: 'Other amount ($)' })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/main$/),
    );
    expect(screen.getByTestId('location')).toHaveAttribute('data-nav', 'REPLACE');
  });

  it('opens the donate flow at / and rewrites the URL to the pinned Stream (#576 decision 1)', async () => {
    renderAt('/');
    // No landing page: / is the donate flow itself.
    expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
    expect(screen.queryByText('European Speedrunner Assembly')).not.toBeInTheDocument();
    // Once the Event and Stream are known the URL becomes
    // /donate/<event>/<stream> with replace — as on /donate.
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/main$/),
    );
    expect(screen.getByTestId('location')).toHaveAttribute('data-nav', 'REPLACE');
  });

  it('selects among 2+ active Events on name, theme and stream count cards (#399)', async () => {
    const e2Channels = [
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
      { ...channel, id: 'c4', name: 'Bonus', slug: 'bonus', event_id: 'e2' },
    ];
    vi.mocked(getPublicEvents).mockResolvedValue([
      publicEvent,
      { ...winterEvent, channels: e2Channels },
    ]);
    vi.mocked(getChannels).mockResolvedValue([channel, ...e2Channels]);
    renderAt('/donate');
    const marathon = await screen.findByRole('button', { name: /Marathon/ });
    const winter = screen.getByRole('button', { name: /Winter Blast/ });
    expect(marathon).toHaveTextContent('1 stream');
    expect(within(marathon).queryByText('Winter')).not.toBeInTheDocument();
    expect(within(winter).getByText('Winter')).toBeInTheDocument();
    expect(winter).toHaveTextContent('2 streams');
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    fireEvent.click(winter);
    expect(await screen.findByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stream 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stream 2' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Marathon/ })).not.toBeInTheDocument();
  });

  it('keeps the picked Event bound across re-entry in the session (#399)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
    ]);
    const first = renderAt('/donate');
    fireEvent.click(await screen.findByRole('button', { name: /Winter Blast/ }));
    await screen.findByRole('heading', { name: 'Winter Blast' });
    first.unmount();
    renderAt('/donate');
    expect(await screen.findByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Marathon/ })).not.toBeInTheDocument();
  });

  it("shows each Event's total on its picker card (#581: always shown)", async () => {
    vi.mocked(getFeatureFlags).mockResolvedValue({
      auctions: false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: false,
      'seasonal-themes': false,
    });
    vi.mocked(getEventTotal).mockImplementation((slug) =>
      Promise.resolve(slug === winterEvent.slug ? 250000 : 100000),
    );
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    render(
      <FeatureFlagsProvider>
        <MemoryRouter initialEntries={['/donate']}>
          <CartProvider>
            <Routes>
              <Route path="/donate" element={<DonateEntry />} />
            </Routes>
          </CartProvider>
        </MemoryRouter>
      </FeatureFlagsProvider>,
    );
    expect(
      await screen.findByRole('button', { name: /Winter Blast.*Raised so far: \$2500\.00/ }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: /Marathon.*Raised so far: \$1000\.00/ }),
    ).toBeInTheDocument();
  });

  it('pins the URL to the picked Event, keeping the query (#399/#400)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
    ]);
    renderAt('/donate?tab=rewards');
    fireEvent.click(await screen.findByRole('button', { name: /Winter Blast/ }));
    expect(await screen.findByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/donate/winter-blast?tab=rewards');
  });

  it('saves the draft as soon as the amount and Stream are known, not the obsolete cart', async () => {
    sessionStorage.setItem('donation_cart_v1', '{"topUp":"99"}');
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: '$10' }));
    expect(await screen.findByText(/No rewards available/)).toBeInTheDocument();
    expect(mainButton()).toBeEnabled();
    expect(screen.queryByRole('button', { name: /previous|next/i })).not.toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem('donation_draft_v1')).toContain('1000'));
    expect(sessionStorage.getItem('donation_cart_v1')).toBeNull();
  });

  it('highlights the preset amount button matching the current amount', async () => {
    renderAt();
    const ten = await screen.findByRole('button', { name: '$10' });
    expect(ten).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '$25' }));
    expect(screen.getByRole('button', { name: '$25' })).toHaveAttribute('aria-pressed', 'true');
    expect(ten).toHaveAttribute('aria-pressed', 'false');
    const input = screen.getByRole('spinbutton', { name: 'Other amount ($)' });
    fireEvent.change(input, { target: { value: '7' } });
    expect(ten).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '$25' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.change(input, { target: { value: '50.00' } });
    expect(screen.getByRole('button', { name: '$50' })).toHaveAttribute('aria-pressed', 'true');
  });

  it.each(['', '   ', 'not-an-email'])(
    'requires a valid email before checkout when the address is %j',
    async (address) => {
      localStorage.setItem('last_donor_email', address);
      save(saved());
      vi.mocked(createPledge).mockResolvedValue(payment());
      vi.mocked(reconcilePledge).mockResolvedValue(payment());
      renderAt();
      await waitFor(() => expect(payButton()).toBeEnabled());
      const email = screen.getByRole('textbox', { name: /^Email address/ });
      fireEvent.click(payButton());
      expect(createPledge).not.toHaveBeenCalled();
      expect(email).toBeRequired();
      expect(email).toBeInvalid();
      expect(screen.queryByText('Email address (optional)')).not.toBeInTheDocument();

      fireEvent.change(email, { target: { value: 'donor@example.com' } });
      expect(email).toBeValid();
      fireEvent.click(payButton());
      await waitFor(() =>
        expect(createPledge).toHaveBeenCalledWith(
          expect.objectContaining({ email: 'donor@example.com' }),
        ),
      );
      expect(await screen.findByRole('heading', { name: /Pending donation/ })).toBeInTheDocument();
    },
  );

  it('requires at least $1 and keeps name/email prefills on the review exit', async () => {
    localStorage.setItem('last_donor_email', 'donor@example.com');
    localStorage.setItem('last_donor_display_name', 'Reader');
    renderAt();
    const amount = await screen.findByRole('spinbutton', { name: 'Other amount ($)' });
    fireEvent.change(amount, { target: { value: '0.99' } });
    expect(mainButton()).toBeDisabled();
    expect(screen.getByText('Minimum donation amount is $1.00.')).toBeInTheDocument();
    fireEvent.change(amount, { target: { value: '1' } });
    await waitFor(() => expect(mainButton()).toBeEnabled());
    fireEvent.click(mainButton());
    expect(await screen.findByRole('heading', { name: 'Review' })).toBeInTheDocument();
    await waitFor(() => expect(payButton()).toBeEnabled());
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveAttribute('maxlength', '500');
    expect(screen.getByRole('textbox', { name: 'Display name' })).toHaveValue('Reader');
    expect(screen.getByRole('textbox', { name: 'Email address (required)' })).toHaveValue(
      'donor@example.com',
    );
    // No picks: no category sections and no unused-money caveats — the Help
    // page explains unused money (#575 decisions 1, 2).
    expect(screen.queryByRole('region', { name: /review/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Unused/i)).not.toBeInTheDocument();
    expect(screen.getByText('Donation amount').parentElement).toHaveTextContent('$1.00');
    expect(screen.queryByText(/Wallet credit returned/i)).not.toBeInTheDocument();
  });

  it('shows the 500-character message limit in the label and a live counter (#150)', async () => {
    renderAt();
    fireEvent.change(await screen.findByRole('spinbutton', { name: 'Other amount ($)' }), {
      target: { value: '5' },
    });
    await waitFor(() => expect(mainButton()).toBeEnabled());
    fireEvent.click(mainButton());
    const message = await screen.findByRole('textbox', { name: 'Message' });
    expect(message.closest('label')).toHaveTextContent('500 characters maximum');
    expect(screen.getByText(/^0\/500/)).toBeInTheDocument();
    fireEvent.change(message, { target: { value: 'GL HF' } });
    expect(screen.getByText(/^5\/500/)).toBeInTheDocument();
  });

  it('discloses the email uses in an InfoTip linking to Help (#81)', async () => {
    save(saved());
    renderAt();
    await screen.findByRole('textbox', { name: 'Email address (required)' });
    const tip = screen.getByLabelText(
      /We use your email to identify your donation, take payment through Stripe, and send your donation email — the link in it unlocks your wallet\. We never use it for marketing, never sell it, and share it only with Stripe\. More in Help/,
    );
    expect(tip).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'More in Help' });
    expect(link).toHaveAttribute('href', '/help#your-data-gdpr');
    expect(screen.getByRole('textbox', { name: 'Email address (required)' })).toHaveAttribute(
      'type',
      'email',
    );
  });

  it('with no picks shows no category sections — just the target line, the amount and pay (#575)', async () => {
    vi.mocked(getDefaultTargetPreview).mockResolvedValue({
      target: { id: 'g1', title: 'Glitch run' },
      chain: [{ id: 'g1', title: 'Glitch run', remaining_cents: 5000 }],
    });
    save(saved({ amountCents: 5000 }));
    renderAt();
    // A category gets a section only when the donor picked something in it.
    expect(screen.queryByRole('region', { name: /review/ })).not.toBeInTheDocument();
    expect(await screen.findByTestId('review-target-line')).toHaveTextContent(
      "Your $50.00 also goes toward Glitch run, this stream's current target.",
    );
    expect(screen.getByText('Donation amount').parentElement).toHaveTextContent('$50.00');
    // Unused money is not mentioned, no wallet rows without credit, and no
    // availability line (#575 decisions 2, 6, 7).
    expect(screen.queryByText(/Unused/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Wallet credit applied/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/You pay/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/can close before your payment completes/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/moderator|reserv|eligibility/i)).not.toBeInTheDocument();
  });

  it('shows a target top-up as a split bar, with no availability line (#575)', async () => {
    save(
      saved({
        selections: [
          {
            kind: 'TARGET',
            variant_id: null,
            target_id: 'g1',
            label: 'Glitch run',
            amount_cents: 200,
            insertion_order: 0,
          },
        ],
      }),
    );
    vi.mocked(getTargets).mockResolvedValue([
      { event_id: 'e1', id: 'g1', title: 'Glitch run', current_cents: 0, target_cents: 10000 },
    ]);
    renderAt();
    const targets = await screen.findByRole('region', { name: 'Targets review' });
    // The row leads with the total and splits it underneath (#575).
    await waitFor(() => expect(targets).toHaveTextContent('Glitch run$10.00'));
    expect(within(targets).getByTestId('review-row-split')).toHaveTextContent(
      'Your pick: $2.00Rest of your donation: +$8.00',
    );
    // Neither the old per-category caveat nor a replacement for it.
    expect(
      screen.queryByText('Selections are subject to availability when payment completes.'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/can close before your payment completes/i)).not.toBeInTheDocument();
  });

  it('keeps a draft saved before the goal -> target rename and reads it as targets (#510)', async () => {
    localStorage.setItem(
      'donation_draft_v1',
      JSON.stringify({
        ...saved({ pendingToken: null }),
        tab: 'goals',
        selections: [
          {
            kind: 'GOAL',
            variant_id: null,
            target_id: 'g1',
            label: 'Glitch run',
            amount_cents: 200,
            insertion_order: 0,
          },
        ],
      }),
    );
    vi.mocked(getTargets).mockResolvedValue([
      { event_id: 'e1', id: 'g1', title: 'Glitch run', current_cents: 0, target_cents: 10000 },
    ]);
    renderAt();
    const targets = await screen.findByRole('region', { name: 'Targets review' });
    await waitFor(() => expect(targets).toHaveTextContent('Glitch run$10.00'));
    // Not dropped as invalid.
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!)).toMatchObject({
      id: 'draft-one',
    });
  });

  it('browses categories freely with one switch per pool, an overage and an explicit raise action', async () => {
    vi.mocked(getRewards).mockResolvedValue([{ ...reward, cost_cents: 2500 }]);
    renderAt();
    await choose('$5');
    expect(screen.getByRole('group', { name: 'Incentive categories' })).toBeInTheDocument();
    for (const pool of ['Rewards', 'Polls', 'Targets'] as const) {
      expect(poolTab(pool)).toBeInTheDocument();
    }
    // A fresh draft opens on the first category.
    expect(poolTab('Rewards')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('img', { name: 'Digital Reward' })).toHaveAttribute(
      'src',
      '/reward.png',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    // Over budget: the main button becomes the one-click raise and Review is
    // out of reach until every Pool fits (#576 decision 11).
    expect(
      await screen.findByRole('button', { name: /raise my donation to \$25\.00/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Review/ })).not.toBeInTheDocument();
    fireEvent.click(poolTab('Rewards'));
    // Over budget is marked in the label, never signalled by colour alone
    // (#574).
    expect(within(poolTab('Rewards')).getByText('!')).toBeInTheDocument();
    expect(poolTab('Rewards')).toHaveTextContent('$25.00');
    // On the accent fill the ink is the CTA ink, readable on every theme's
    // accent — the #529 contrast finding, kept fixed (#574). Asserted on the
    // inline style: jsdom resolves an unfillable var() token to the property's
    // initial value in getComputedStyle.
    expect(poolTab('Rewards').style.getPropertyValue('color')).toBe('var(--cta-text)');
    // Its bar is the error red, framed so it stands out on the accent.
    // Asserted on the inline style: jsdom cannot resolve a var() token through
    // the background shorthand in getComputedStyle.
    const rewardsFill = () => within(poolTab('Rewards')).getByTestId('progress-fill');
    expect(rewardsFill().style.getPropertyValue('background')).toBe('var(--danger-text)');
    expect(rewardsFill().closest('.ring-2')).toBeInTheDocument();
    // The donation amount is marked as the error, and a tooltip says why.
    const donation = within(screen.getByTestId('donate-bottom-bar')).getByRole('group');
    expect(donation).toHaveTextContent('Donation$5.00');
    expect(donation).toHaveAccessibleDescription(
      'You picked $25.00 in rewards, but your donation is $5.00. Raise it to $25.00 or remove some picks.',
    );
    expect(donation).toHaveAttribute('tabindex', '0');
    expect(within(donation).getByText('$5.00').style.getPropertyValue('color')).toBe(
      'var(--danger-text)',
    );
    fireEvent.click(poolTab('Targets'));
    expect(poolTab('Targets')).toHaveAttribute('aria-pressed', 'true');
    expect(poolTab('Rewards')).toHaveAttribute('aria-pressed', 'false');
    // Off the accent fill the over-budget tab carries the error tint, and its
    // text keeps the normal ink.
    expect(poolTab('Rewards').style.getPropertyValue('color')).toBe('');
    expect(poolTab('Rewards').style.getPropertyValue('background')).toBe('var(--danger-tint)');
    expect(rewardsFill().style.getPropertyValue('background')).toBe('var(--danger-text)');
    expect(await screen.findByText(/No active targets/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /raise my donation to \$25\.00/i }));
    expect(await screen.findByRole('button', { name: /^Review/ })).toBeEnabled();
    // Everything fits again: no error, no tooltip.
    expect(
      within(screen.getByTestId('donate-bottom-bar')).queryByRole('tooltip'),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Review/ }));
    expect(await screen.findByRole('region', { name: 'Rewards review' })).toHaveTextContent(
      '$25.00',
    );
  });

  it('is one category switcher with one pool meter per tab (#576 e, #517)', async () => {
    // One open poll, so the unused Polls category has something to glow for
    // (#529); the reward and target lists stay empty.
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 0,
        options: [{ id: 'o1', label: 'Runner', votes_cents: 0 }],
      },
    ]);
    renderAt();
    await choose('$5');
    // jsdom does no layout: pin the one-switcher structure (#576 e): three
    // tabs, each carrying its own pool meter, from 320px up (#510).
    const group = screen.getByRole('group', { name: 'Incentive categories' });
    expect(group).toHaveClass('grid', 'grid-cols-3');
    // The switcher sticks with its bars below 1024px (#576 decision 4).
    expect(group).toHaveClass('sticky', 'lg:hidden');
    // Below the navbar, which sticks at the top of the window too (#581).
    expect(group).toHaveClass('top-[var(--nav-bottom)]');
    expect(group.querySelectorAll('button')).toHaveLength(3);
    // The one category mapping walks rewards, polls, targets.
    expect(Array.from(group.querySelectorAll('button')).map((b) => b.textContent)).toEqual([
      expect.stringContaining('Rewards'),
      expect.stringContaining('Polls'),
      expect.stringContaining('Targets'),
    ]);
    for (const pool of ['Rewards', 'Polls', 'Targets'] as const) {
      const tab = poolTab(pool);
      expect(tab.parentElement).toBe(group);
      expect(tab).toHaveClass('min-w-0');
      expect(tab).toHaveTextContent('$0.00');
      expect(within(tab).getByTestId('progress-fill')).toHaveStyle({ width: '0%' });
      // The selected tab is filled with the accent, so its bar takes the CTA ink. The fill
      // colour is asserted on the inline style: jsdom cannot resolve a var()
      // token through the background shorthand in getComputedStyle.
      expect(within(tab).getByTestId('progress-fill').style.getPropertyValue('background')).toBe(
        pool === 'Rewards' ? 'var(--cta-text)' : 'var(--grad)',
      );
    }
    // An unallocated pool with something to pick glows inside its trough (a
    // slow pulse); the selected tab already carries the accent fill, so it adds
    // no second cue, and the empty Targets list stays dark (#517, #529, #576 a).
    fireEvent.click(poolTab('Polls'));
    expect(within(poolTab('Polls')).queryByTestId('progress-glow')).toBeNull();
    fireEvent.click(poolTab('Rewards'));
    expect(within(poolTab('Polls')).getByTestId('progress-glow').className).toContain(
      'animate-pool-glow',
    );
    expect(within(poolTab('Targets')).queryByTestId('progress-glow')).toBeNull();
  });

  it('keeps the empty-category glow off for an empty category (#529)', async () => {
    // The default mocks: no rewards, no polls, no targets.
    renderAt();
    await choose('$5');
    // An empty list holds nothing to point the donor at, so it stays dark — as
    // does the heading's own meter (#576 a: never when nothing is pickable).
    for (const pool of ['Rewards', 'Polls', 'Targets'] as const) {
      expect(within(poolTab(pool)).queryByTestId('progress-glow')).toBeNull();
    }
    const pollsHeading = within(screen.getByRole('region', { name: 'Polls' })).getByTestId(
      'category-heading',
    );
    expect(within(pollsHeading).queryByTestId('progress-glow')).toBeNull();
  });

  it('keeps the empty-category glow off while everything in a category is unavailable (#529)', async () => {
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Closed poll',
        is_active: false,
        total_votes_cents: 0,
        options: [{ id: 'o1', label: 'Runner', votes_cents: 0 }],
      },
    ]);
    vi.mocked(getTargets).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'g1',
        title: 'Done target',
        current_cents: 10000,
        target_cents: 10000,
        is_complete: true,
      },
    ]);
    vi.mocked(getRewards).mockResolvedValue([
      { ...reward, quantity_total: 1, quantity_claimed: 1 },
    ]);
    renderAt();
    await choose('$5');
    for (const pool of ['Rewards', 'Polls', 'Targets'] as const) {
      expect(within(poolTab(pool)).queryByTestId('progress-glow')).toBeNull();
    }
  });

  it('glows an unused category that holds something to pick now (#529, #576 a)', async () => {
    vi.mocked(getTargets).mockResolvedValue([
      { event_id: 'e1', id: 'g1', title: 'Glitch run', current_cents: 0, target_cents: 10000 },
    ]);
    renderAt();
    await choose('$5');
    // Desktop: the column heading's bar glows while the category holds nothing.
    const heading = within(screen.getByRole('region', { name: 'Targets' })).getByTestId(
      'category-heading',
    );
    expect(within(heading).getByTestId('progress-glow').className).toContain('animate-pool-glow');
    // Below 1024px: every unselected tab with nothing picked glows (#576 a).
    fireEvent.click(poolTab('Polls'));
    expect(within(poolTab('Targets')).getByTestId('progress-glow')).toBeInTheDocument();
    // Picked: the glow goes out with the money.
    fireEvent.click(poolTab('Targets'));
    fireEvent.change(screen.getByPlaceholderText('0.00'), {
      target: { value: '2.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(within(poolTab('Targets')).queryByTestId('progress-glow')).toBeNull(),
    );
  });

  it('keeps the column headings and their progress bars in view (#576 decisions 3–4)', async () => {
    renderAt();
    await choose('$5');
    for (const title of ['Rewards', 'Polls', 'Targets']) {
      const section = screen.getByRole('region', { name: title });
      const heading = within(section).getByTestId('category-heading');
      // Sticky at desktop, with its own pool meter.
      expect(heading).toHaveClass('lg:sticky', 'lg:top-[var(--nav-bottom)]');
      expect(within(heading).getByTestId('progress-track')).toBeInTheDocument();
      expect(within(heading).getByRole('heading', { name: title })).toBeInTheDocument();
    }
  });

  it('folds a category with more than 5 items, with the first one open (#576 decision 5)', async () => {
    vi.mocked(getTargets).mockResolvedValue(
      Array.from({ length: 6 }, (_, i) => ({
        event_id: 'e1',
        id: `g${i}`,
        title: `Target ${i}`,
        current_cents: 0,
        target_cents: 10000,
      })),
    );
    renderAt();
    await choose('$5');
    const toggles = await screen.findAllByRole('button', { name: /^Target \d/ });
    expect(toggles).toHaveLength(6);
    expect(toggles[0]).toHaveAttribute('aria-expanded', 'true');
    for (const t of toggles.slice(1)) expect(t).toHaveAttribute('aria-expanded', 'false');
    // A folded card shows its summary line, not its amount field.
    expect(toggles[1]).toHaveTextContent('$0.00 of $100.00');
    expect(screen.getAllByPlaceholderText('0.00')).toHaveLength(1);
    // Clicking a folded card opens it, and never closes the others.
    fireEvent.click(toggles[1]!);
    expect(toggles[1]).toHaveAttribute('aria-expanded', 'true');
    expect(toggles[0]).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByPlaceholderText('0.00')).toHaveLength(2);
  });

  it('shows the totals and the picks in the always-visible bottom bar, with Skip incentives first (#576 decision 6)', async () => {
    vi.mocked(getTargets).mockResolvedValue([
      { event_id: 'e1', id: 'g1', title: 'Glitch run', current_cents: 0, target_cents: 10000 },
    ]);
    renderAt();
    await choose('$5');
    const bar = screen.getByTestId('donate-bottom-bar');
    // Always visible at the window's bottom edge.
    expect(bar).toHaveClass('fixed', 'bottom-0');
    within(bar).getByText('Donation');
    // The amount waits out a catalog refresh that is still in flight (#403).
    await within(bar).findByText('$5.00');
    // The totals and the picks, per category.
    expect(within(bar).getByText('Polls:').parentElement).toHaveTextContent('nothing picked');
    expect(within(bar).getByText('Targets:').parentElement).toHaveTextContent('nothing picked');
    const summary = (pool: string) =>
      within(bar).getByText(`${pool}:`).parentElement!.parentElement!;
    expect(summary('Rewards')).toHaveTextContent('$0.00 of $5.00');
    // Until something is picked the button reads "Skip incentives" (#576 decision 6).
    expect(within(bar).getByRole('button', { name: /skip incentives/i })).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('0.00'), {
      target: { value: '2.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(within(bar).getByText('Targets:').parentElement).toHaveTextContent('Glitch run');
    expect(summary('Targets')).toHaveTextContent('$2.00 of $5.00');
    expect(within(bar).getByRole('button', { name: /^Review/ })).toBeInTheDocument();
  });

  it('turns the pay button into Raise my donation when the picks are over budget (#576 decision 11)', async () => {
    save(
      saved({
        amountCents: 500,
        selections: [
          {
            kind: 'REWARD',
            target_id: 'r1',
            variant_id: null,
            amount_cents: 2500,
            label: 'Digital Reward',
            insertion_order: 0,
          },
        ],
      }),
    );
    vi.mocked(getRewards).mockResolvedValue([{ ...reward, cost_cents: 2500 }]);
    renderAt();
    // Reached with browser Forward after lowering the amount: the pay button
    // becomes the one-click raise (#576 decision 11).
    expect(await screen.findByRole('heading', { name: 'Review' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /confirm & donate/i })).not.toBeInTheDocument();
    // One copy in the payment card, one in the fixed bottom bar (#576 decisions 8–9).
    const raises = await screen.findAllByRole('button', { name: /raise my donation to \$25\.00/i });
    expect(raises).toHaveLength(2);
    expect(raises[0]).toBeEnabled();
    fireEvent.click(raises[0]!);
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: /confirm & donate/i })).toHaveLength(2),
    );
  });

  it('rows lead with the total and show the top-up as a split bar; the target line names the live preview (#575)', async () => {
    save(
      saved({
        amountCents: 1000,
        selections: [
          {
            kind: 'POLL_VOTE',
            variant_id: null,
            target_id: 'o1',
            poll_id: 'p1',
            label: 'Runner',
            amount_cents: 200,
            insertion_order: 0,
          },
        ],
      }),
    );
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Runner poll',
        total_votes_cents: 0,
        options: [{ id: 'o1', label: 'Runner', votes_cents: 0 }],
      },
    ]);
    vi.mocked(getDefaultTargetPreview).mockResolvedValue({
      target: { id: 'g1', title: 'Glitch run' },
      chain: [{ id: 'g1', title: 'Glitch run', remaining_cents: 5000 }],
    });
    renderAt();
    const polls = await screen.findByRole('region', { name: 'Polls review' });
    await waitFor(() =>
      expect(within(polls).getByTestId('review-row-total')).toHaveTextContent('$10.00'),
    );
    expect(polls).toHaveTextContent('Runner$10.00');
    // A topped-up row shows its split, explained by one key and by labels for
    // screen readers, not by a sentence (#575 decision 4).
    const split = within(polls).getByTestId('review-row-split');
    expect(split).toHaveTextContent('Your pick: $2.00Rest of your donation: +$8.00');
    expect(split.querySelector('[style]')).toHaveStyle({ width: '20%' });
    expect(screen.getAllByTestId('review-split-key')).toHaveLength(1);
    expect(polls).not.toHaveTextContent('You chose');
    expect(within(polls).queryByTestId('review-auto-note')).not.toBeInTheDocument();
    expect(polls).not.toHaveTextContent('locked');
    // #516: the only control is the category's one ✕ — never one per row.
    expect(within(polls).getAllByRole('button')).toHaveLength(1);
    expect(
      within(polls).getByRole('button', {
        name: 'Remove the money added automatically to your polls',
      }),
    ).toBeInTheDocument();
    // No target picked: the target line names the stream's current target
    // from the live preview (#575 decision 3). The first target takes it all,
    // so no "and other targets".
    expect(await screen.findByTestId('review-target-line')).toHaveTextContent(
      "Your $10.00 also goes toward Glitch run, this stream's current target.",
    );
    expect(screen.queryByText(/can close before your payment completes/i)).not.toBeInTheDocument();
  });

  it('adds "and other targets" when the first target cannot take it all (#575)', async () => {
    vi.mocked(getDefaultTargetPreview).mockResolvedValue({
      target: { id: 'g1', title: 'Glitch run' },
      chain: [{ id: 'g1', title: 'Glitch run', remaining_cents: 300 }],
    });
    save(saved({ amountCents: 1000 }));
    renderAt();
    expect(await screen.findByTestId('review-target-line')).toHaveTextContent(
      "Your $10.00 also goes toward Glitch run, this stream's current target, and other targets.",
    );
  });

  it('falls back to the generic target line when the live preview fails (#575)', async () => {
    vi.mocked(getDefaultTargetPreview).mockRejectedValue(new Error('offline'));
    save(saved({ amountCents: 1000 }));
    renderAt();
    expect(await screen.findByTestId('review-target-line')).toHaveTextContent(
      "Your donation also helps fund this stream's targets.",
    );
  });

  it('shows no target line when no target is eligible (#575)', async () => {
    vi.mocked(getDefaultTargetPreview).mockResolvedValue({ target: null, chain: [] });
    save(saved({ amountCents: 1000 }));
    renderAt();
    await waitFor(() => expect(payButton()).toBeEnabled());
    expect(screen.queryByTestId('review-target-line')).not.toBeInTheDocument();
  });

  it('caps a target row at its remaining need and names the remainder only when it moves (#575, #201)', async () => {
    save(
      saved({
        selections: [
          {
            kind: 'TARGET',
            variant_id: null,
            target_id: 'g1',
            label: 'Glitch run',
            amount_cents: 1000,
            insertion_order: 0,
          },
        ],
      }),
    );
    vi.mocked(getTargets).mockResolvedValue([
      { event_id: 'e1', id: 'g1', title: 'Glitch run', current_cents: 700, target_cents: 1000 },
    ]);
    vi.mocked(getDefaultTargetPreview).mockResolvedValue({
      target: { id: 'g1', title: 'Glitch run' },
      chain: [
        { id: 'g1', title: 'Glitch run', remaining_cents: 300 },
        { id: 'g2', title: 'Second target', remaining_cents: 5000 },
      ],
    });
    renderAt();
    const targets = await screen.findByRole('region', { name: 'Targets review' });
    // One line replaces the old two cap paragraphs: the row leads with what
    // the target gets, and the remainder is named because another target
    // takes it (#575 decision 5).
    const note = await within(targets).findByTestId('review-cap-note');
    expect(note).toHaveTextContent(
      'It only needs $3.00 more. The other $7.00 goes to other targets.',
    );
    expect(within(targets).getByTestId('review-row-total')).toHaveTextContent('$3.00');
    expect(targets).toHaveTextContent('Glitch run$3.00');
    // The immutable plan is unchanged: the donor still pledged the full amount.
    expect(screen.getByText('Donation amount').parentElement).toHaveTextContent('$10.00');
  });

  it('says nothing about capped money that no target takes (#575)', async () => {
    save(
      saved({
        selections: [
          {
            kind: 'TARGET',
            variant_id: null,
            target_id: 'g1',
            label: 'Glitch run',
            amount_cents: 1000,
            insertion_order: 0,
          },
        ],
      }),
    );
    vi.mocked(getTargets).mockResolvedValue([
      { event_id: 'e1', id: 'g1', title: 'Glitch run', current_cents: 700, target_cents: 1000 },
    ]);
    vi.mocked(getDefaultTargetPreview).mockRejectedValue(new Error('offline'));
    renderAt();
    const targets = await screen.findByRole('region', { name: 'Targets review' });
    const note = await within(targets).findByTestId('review-cap-note');
    expect(note).toHaveTextContent('It only needs $3.00 more.');
    expect(note).not.toHaveTextContent('goes to other targets');
  });

  it('recalculates Wallet credit on review and shows only the totals that apply (#575)', async () => {
    localStorage.setItem('donor_session_active', '1');
    vi.mocked(getDonor).mockResolvedValue({
      id: 'donor',
      email: 'owner@example.com',
      balance_remaining: 975,
      total_donated: 1000,
      donations: [],
      reward_claims: [],
      poll_votes: [],
      fund_contributions: [],
      custom_entries: [],
    });
    save(saved({ amountCents: 1000 }));
    renderAt();
    await waitFor(() => expect(payButton()).toBeEnabled());
    // Credit applied: both wallet rows show, "You pay" names the new money.
    expect(screen.getByText('Wallet credit applied').parentElement).toHaveTextContent('$9.50');
    expect(screen.getByText('You pay').parentElement).toHaveTextContent('$0.50');
    // Nothing ships: no shipping row at all (#575 decision 6).
    expect(screen.queryByText('Shipping')).not.toBeInTheDocument();
  });

  it('keeps the Message field focused and keeps its keystrokes through a background catalog refresh', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    try {
      save(saved({ amountCents: 1000 }));
      renderAt('/donate/marathon/main');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      const message = screen.getByRole('textbox', { name: 'Message' });
      message.focus();
      expect(message).toHaveFocus();
      // A keystroke while the 15 s refresh request is in flight is never dropped,
      // and the refresh never disables or blurs the field being typed in.
      const catalog = deferred<Reward[]>();
      vi.mocked(getRewards).mockReturnValueOnce(catalog.promise);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(INCENTIVES_POLL_MS);
      });
      expect(message).toBeEnabled();
      expect(message).toHaveFocus();
      // No review control is disabled or deadened by the refresh either.
      expect(payButton()).toBeEnabled();
      expect(screen.getByRole('button', { name: /Edit amount or incentives/ })).toBeEnabled();
      fireEvent.change(message, { target: { value: 'typed while refreshing' } });
      expect(screen.getByText(/^22\/500/)).toBeInTheDocument();
      await act(async () => {
        catalog.resolve([]);
      });
      expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
        'typed while refreshing',
      );
      // Once the refresh lands, the review is still armed and the field untouched.
      expect(message).toBeEnabled();
      expect(message).toHaveFocus();
      expect(payButton()).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes the donor\u2019s clicks through a background catalog refresh instead of eating them', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    try {
      vi.mocked(getRewards).mockResolvedValue([reward]);
      save(saved({ amountCents: 1000, lastStep: 'donate' }));
      renderAt('/donate/marathon/main');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
      // The 15 s refresh request stays in flight while the donor works.
      const catalog = deferred<Reward[]>();
      vi.mocked(getRewards).mockReturnValueOnce(catalog.promise);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(INCENTIVES_POLL_MS);
      });
      // Add to pledge lands.
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
      expect(
        JSON.parse(localStorage.getItem('donation_draft_v1')!).selections.map(
          (s: { target_id: string }) => s.target_id,
        ),
      ).toEqual(['r1']);
      // And so do the header amount buttons.
      fireEvent.click(screen.getByRole('button', { name: '$25' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).amountCents).toBe(2500);
      expect(screen.getByRole('button', { name: 'Increase quantity' })).toBeInTheDocument();
      await act(async () => {
        catalog.resolve([]);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('names the bound Event and Stream above the amount-only pay button (#401)', async () => {
    save(saved({ amountCents: 2500 }));
    renderAt();
    const pay = await findPayButton();
    const line = screen.getByText(/You are donating to/);
    expect(line).toHaveTextContent('You are donating to Marathon — Stream 1');
    // The line sits in the payment card directly above the pay button's dock.
    expect(pay.parentElement!.previousElementSibling).toBe(line);
    expect(pay).not.toHaveTextContent('Marathon');
  });

  it('keeps confirmed physical cost in new money and shows the shipping row only when something ships (#575)', async () => {
    localStorage.setItem('donor_session_active', '1');
    vi.mocked(getDonor).mockResolvedValue({
      id: 'donor',
      email: 'owner@example.com',
      balance_remaining: 2000,
      total_donated: 2000,
      donations: [],
      reward_claims: [],
      poll_votes: [],
      fund_contributions: [],
      custom_entries: [],
    });
    vi.mocked(getRewards).mockResolvedValue([{ ...reward, type: 'PHYSICAL' }]);
    save(
      saved({
        amountCents: 1000,
        selections: [
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'r1',
            amount_cents: 500,
            label: 'Digital Reward',
            unit_price_cents: 500,
            reward_type: 'PHYSICAL',
            insertion_order: 0,
          },
        ],
      }),
    );
    renderAt();
    await waitFor(() => expect(payButton()).toBeEnabled());
    expect(screen.getByText('Wallet credit applied').parentElement).toHaveTextContent('$5.00');
    expect(screen.getByText('You pay').parentElement).toHaveTextContent('$5.00');
    expect(screen.getByText('Shipping').parentElement).toHaveTextContent(
      'Added at payment; outside the donation',
    );
  });

  it('uses entered amounts, not auto top-ups, in poll and target impact previews (#507)', async () => {
    save(
      saved({
        amountCents: 1000,
        lastStep: 'donate',
        tab: 'polls',
        selections: [
          {
            kind: 'POLL_VOTE',
            variant_id: null,
            target_id: 'o1',
            poll_id: 'p1',
            label: 'Runner',
            amount_cents: 200,
            insertion_order: 0,
          },
          {
            kind: 'TARGET',
            variant_id: null,
            target_id: 'g1',
            label: 'Glitch run',
            amount_cents: 200,
            insertion_order: 1,
          },
        ],
      }),
    );
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 2300,
        options: [
          { id: 'o1', label: 'Runner', votes_cents: 100 },
          { id: 'o2', label: 'Leader', votes_cents: 2200 },
        ],
      },
    ]);
    vi.mocked(getTargets).mockResolvedValue([
      { event_id: 'e1', id: 'g1', title: 'Glitch run', current_cents: 500, target_cents: 2000 },
    ]);
    renderAt('/donate');
    // $1 + $2 entered = $3 of the $22 leader; the $8 auto top-up shows at review (#507).
    const pollsSection = await screen.findByRole('region', { name: 'Polls' });
    expect(
      parseFloat((await within(pollsSection).findByTestId('progress-preview')).style.width),
    ).toBeCloseTo((300 / 2200) * 100);
    // $5 raised + $2 entered = $7 of $20.
    const targetsSection = screen.getByRole('region', { name: 'Targets' });
    await waitFor(() =>
      expect(within(targetsSection).getByTestId('progress-preview')).toHaveStyle({ width: '35%' }),
    );
  });

  // o1 projects to $3 (of current $1); o2 holds $6; the write-in stages $8.
  it.each([
    { auto_approve: true, width: '37.5%' },
    { auto_approve: false, width: '50%' },
  ])(
    'counts a write-in as a projected leader only when auto-approved ($auto_approve) (#507)',
    async ({ auto_approve, width }) => {
      save(
        saved({
          amountCents: 1000,
          lastStep: 'donate',
          tab: 'polls',
          selections: [
            {
              kind: 'POLL_VOTE',
              variant_id: null,
              target_id: 'o1',
              poll_id: 'p1',
              amount_cents: 200,
              insertion_order: 0,
            },
            {
              kind: 'POLL_CUSTOM',
              variant_id: null,
              target_id: 'p1',
              poll_id: 'p1',
              amount_cents: 800,
              insertion_order: 1,
              data: { label: 'Write-in' },
              label: 'Write-in',
            },
          ],
        }),
      );
      vi.mocked(getPolls).mockResolvedValue([
        {
          event_id: 'e1',
          id: 'p1',
          title: 'Poll',
          total_votes_cents: 700,
          allow_custom_entries: true,
          auto_approve,
          options: [
            { id: 'o1', label: 'Runner', votes_cents: 100 },
            { id: 'o2', label: 'Leader', votes_cents: 600 },
          ],
        },
      ]);
      renderAt('/donate');
      expect(await screen.findByTestId('progress-preview')).toHaveStyle({ width });
    },
  );

  it('keeps staged poll edits out of the pool meter until the per-poll confirm (#76)', async () => {
    save(saved({ amountCents: 1000, lastStep: 'donate', tab: 'polls' }));
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 1000,
        options: [{ id: 'o1', label: 'Runner', votes_cents: 100 }],
      },
    ]);
    renderAt('/donate');

    fireEvent.change(await screen.findByPlaceholderText('0.00'), { target: { value: '2.00' } });
    expect(poolTab('Polls')).toHaveAccessibleName(poolName('Polls $0.00'));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm this poll' }));
    expect(poolTab('Polls')).toHaveAccessibleName(poolName('Polls $2.00'));
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('discards staged poll edits in one click, leaving the cart alone (#518)', async () => {
    save(saved({ amountCents: 1000, lastStep: 'donate', tab: 'polls' }));
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 1000,
        options: [{ id: 'o1', label: 'Runner', votes_cents: 100 }],
      },
    ]);
    renderAt('/donate');

    fireEvent.change(await screen.findByPlaceholderText('0.00'), { target: { value: '2.00' } });
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    // Only staged edits exist, so the control discards them and says so.
    const discard = screen.getByRole('button', { name: 'Discard changes in Poll' });
    expect(discard).toHaveTextContent('Discard changes');
    expect(discard).toBeEnabled();

    fireEvent.click(discard);
    expect(screen.getByPlaceholderText('0.00')).toHaveValue('');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(poolTab('Polls')).toHaveAccessibleName(poolName('Polls $0.00'));
    // Local state only: the draft cart never saw the staged edit.
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toEqual([]);
  });

  it('resets a poll with several committed votes and a write-in in one click (#518)', async () => {
    save(
      saved({
        amountCents: 1000,
        lastStep: 'donate',
        tab: 'polls',
        selections: [
          {
            kind: 'POLL_VOTE',
            variant_id: null,
            target_id: 'o1',
            poll_id: 'p1',
            label: 'Runner',
            amount_cents: 200,
            insertion_order: 0,
          },
          {
            kind: 'POLL_VOTE',
            variant_id: null,
            target_id: 'o2',
            poll_id: 'p1',
            label: 'Racer',
            amount_cents: 300,
            insertion_order: 1,
          },
          {
            kind: 'POLL_CUSTOM',
            variant_id: null,
            target_id: 'p1',
            poll_id: 'p1',
            label: 'Write-in',
            amount_cents: 100,
            insertion_order: 2,
          },
          // A vote in another poll: the reset is scoped to one poll.
          {
            kind: 'POLL_VOTE',
            variant_id: null,
            target_id: 'o3',
            poll_id: 'p2',
            label: 'Other',
            amount_cents: 100,
            insertion_order: 3,
          },
        ],
      }),
    );
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 600,
        allow_custom_entries: true,
        options: [
          { id: 'o1', label: 'Runner', votes_cents: 100 },
          { id: 'o2', label: 'Racer', votes_cents: 100 },
        ],
      },
      {
        event_id: 'e1',
        id: 'p2',
        title: 'Other poll',
        total_votes_cents: 100,
        options: [{ id: 'o3', label: 'Other', votes_cents: 100 }],
      },
    ]);
    renderAt('/donate');

    await screen.findByText('Poll');
    // Rows show the committed amounts and the poll Pool gauge counts both polls.
    const inputs = screen.getAllByPlaceholderText('0.00') as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(['2.00', '3.00', '1.00']);
    expect(screen.getByText(/Your option/)).toBeInTheDocument();
    expect(poolTab('Polls')).toHaveAccessibleName(poolName('Polls $7.00'));

    // Committed votes exist, so the control resets the poll and says so.
    const reset = screen.getByRole('button', { name: 'Reset poll: Poll' });
    expect(reset).toHaveTextContent('Reset poll');
    fireEvent.click(reset);

    // Rows, the write-in, the pool gauge and the cart all clear — but only for
    // this poll.
    expect(
      screen.getAllByPlaceholderText('0.00').map((i) => (i as HTMLInputElement).value),
    ).toEqual(['', '', '1.00']);
    expect(screen.queryByText(/Your option/)).toBeNull();
    expect(poolTab('Polls')).toHaveAccessibleName(poolName('Polls $1.00'));
    expect(
      JSON.parse(localStorage.getItem('donation_draft_v1')!).selections.map(
        (i: { target_id: string }) => i.target_id,
      ),
    ).toEqual(['o3']);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('clears staged edits and committed votes together when a poll has both (#518)', async () => {
    save(
      saved({
        amountCents: 1000,
        lastStep: 'donate',
        tab: 'polls',
        selections: [
          {
            kind: 'POLL_VOTE',
            variant_id: null,
            target_id: 'o1',
            poll_id: 'p1',
            label: 'Runner',
            amount_cents: 200,
            insertion_order: 0,
          },
        ],
      }),
    );
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 1000,
        options: [{ id: 'o1', label: 'Runner', votes_cents: 100 }],
      },
    ]);
    renderAt('/donate');

    fireEvent.change(await screen.findByPlaceholderText('0.00'), { target: { value: '3.00' } });
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    // Both layers at once: one click means "clear this poll", so it resets.
    const reset = screen.getByRole('button', { name: 'Reset poll: Poll' });
    expect(reset).toHaveTextContent('Reset poll');
    fireEvent.click(reset);

    // Not back to the committed $2.00: the staged edit and the vote are gone.
    expect(screen.getByPlaceholderText('0.00')).toHaveValue('');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(poolTab('Polls')).toHaveAccessibleName(poolName('Polls $0.00'));
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toEqual([]);
  });

  it('offers the poll reset disabled when the poll holds neither (#518)', async () => {
    save(saved({ amountCents: 1000, lastStep: 'donate', tab: 'polls' }));
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 1000,
        options: [{ id: 'o1', label: 'Runner', votes_cents: 100 }],
      },
    ]);
    renderAt('/donate');

    await screen.findByPlaceholderText('0.00');
    const reset = screen.getByRole('button', { name: 'Reset poll: Poll' });
    expect(reset).toBeDisabled();
    expect(reset).toHaveTextContent('Reset poll');
  });

  it('clears the reward Pool and the over-budget alert in one click (#518)', async () => {
    save(
      saved({
        amountCents: 500,
        lastStep: 'donate',
        tab: 'rewards',
        selections: [
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'r1',
            label: 'Digital Reward',
            amount_cents: 2500,
            unit_price_cents: 2500,
            insertion_order: 0,
          },
        ],
      }),
    );
    vi.mocked(getRewards).mockResolvedValue([{ ...reward, cost_cents: 2500 }]);
    renderAt('/donate');

    await screen.findByRole('button', { name: 'Clear rewards' });
    expect(poolTab('Rewards')).toHaveAccessibleName(poolName('Rewards $25.00, over budget'));
    // Over budget: the main button is the one-click raise, Review is out of
    // reach until every Pool fits (#576 decision 11).
    expect(
      screen.getByRole('button', { name: /raise my donation to \$25\.00/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Review/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Clear rewards' }));
    // Rows and the pool gauge go back to zero and the over-budget state clears
    // with them.
    expect(poolTab('Rewards')).toHaveAccessibleName(poolName('Rewards $0.00'));
    expect(screen.queryByRole('button', { name: /raise my donation/i })).toBeNull();
    expect(mainButton()).toBeEnabled();
  });

  it('clears the poll Pool and the over-budget alert in one click (#518, #529)', async () => {
    save(
      saved({
        amountCents: 500,
        lastStep: 'donate',
        tab: 'polls',
        selections: [
          {
            kind: 'POLL_VOTE',
            variant_id: null,
            target_id: 'o1',
            poll_id: 'p1',
            label: 'Runner',
            amount_cents: 2500,
            insertion_order: 0,
          },
        ],
      }),
    );
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 1000,
        options: [{ id: 'o1', label: 'Runner', votes_cents: 100 }],
      },
    ]);
    renderAt('/donate');

    await screen.findByPlaceholderText('0.00');
    expect(poolTab('Polls')).toHaveAccessibleName(poolName('Polls $25.00, over budget'));
    // Over budget: the main button is the one-click raise, Review is out of
    // reach until every Pool fits (#576 decision 11).
    expect(
      screen.getByRole('button', { name: /raise my donation to \$25\.00/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Review/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reset poll: Poll' }));
    expect(poolTab('Polls')).toHaveAccessibleName(poolName('Polls $0.00'));
    expect(screen.queryByRole('button', { name: /raise my donation/i })).toBeNull();
    expect(mainButton()).toBeEnabled();
  });

  it('warns about typed but unconfirmed poll amounts before Review and keeps them (#576 decisions 10–11)', async () => {
    save(saved({ amountCents: 1000, lastStep: 'donate', tab: 'polls' }));
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 1000,
        options: [{ id: 'o1', label: 'Runner', votes_cents: 100 }],
      },
    ]);
    renderAt('/donate');

    fireEvent.change(await screen.findByPlaceholderText('0.00'), { target: { value: '2.00' } });
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    // The warning fires before Review, and says the amounts are simply not
    // part of the donation yet — nothing is ever discarded (#576 decision 10).
    fireEvent.click(mainButton());
    expect(
      await screen.findByRole('heading', { name: 'Unconfirmed poll amounts' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'You typed amounts on a poll but did not confirm them. They are not part of your donation yet.',
      ),
    ).toBeInTheDocument();

    // "Go back" closes the warning and keeps the staged edits.
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(screen.queryByRole('heading', { name: 'Unconfirmed poll amounts' })).toBeNull();
    expect(await screen.findByPlaceholderText('0.00')).toHaveValue('2.00');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    // "Review without them" opens the review. Nothing was confirmed: with no
    // picks there is no Polls section (#575).
    fireEvent.click(mainButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Review without them' }));
    await reviewEntered();
    expect(screen.queryByRole('region', { name: 'Polls review' })).not.toBeInTheDocument();

    // Back and Forward lose nothing — the typed amount is still there
    // (#576 decision 11).
    fireEvent.click(screen.getByRole('button', { name: 'history back' }));
    expect(await screen.findByPlaceholderText('0.00')).toHaveValue('2.00');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  it('shows the unconfirmed-poll warning when browser Forward leads to review (#576 decision 10)', async () => {
    save(saved({ amountCents: 1000, lastStep: 'donate', tab: 'polls' }));
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 1000,
        options: [{ id: 'o1', label: 'Runner', votes_cents: 100 }],
      },
    ]);
    renderAt('/donate');
    await screen.findByRole('button', { name: /^(Skip incentives|Review)/ });
    fireEvent.click(mainButton());
    await reviewEntered();
    fireEvent.click(screen.getByRole('button', { name: 'history back' }));
    fireEvent.change(await screen.findByPlaceholderText('0.00'), { target: { value: '2.00' } });

    fireEvent.click(screen.getByRole('button', { name: 'history forward' }));
    expect(
      await screen.findByRole('heading', { name: 'Unconfirmed poll amounts' }),
    ).toBeInTheDocument();
    // "Go back" undoes the pop; the typed amount stays.
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(await screen.findByPlaceholderText('0.00')).toHaveValue('2.00');
  });

  it('has one page heading on each step, and moves the focus to the review one', async () => {
    renderAt('/donate/marathon/main');
    const event = await screen.findByRole('heading', { level: 1 });
    expect(event).toHaveTextContent('Marathon');
    await choose();
    fireEvent.click(mainButton());
    await reviewEntered();
    const review = screen.getByRole('heading', { level: 1 });
    expect(review).toHaveTextContent('Review');
    expect(review).toHaveFocus();
  });

  it('walks Back and Forward between the donate and review steps (#576)', async () => {
    renderAt('/donate');
    await choose();
    expect(await screen.findByRole('button', { name: /^Rewards\s*\$/ })).toBeInTheDocument();
    fireEvent.click(mainButton());
    await screen.findByRole('heading', { name: 'Review' });

    // The browser Back button returns to the donate step (#576).
    fireEvent.click(screen.getByRole('button', { name: 'history back' }));
    expect(await screen.findByRole('button', { name: /^Rewards\s*\$/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Review' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'history forward' }));
    expect(await screen.findByRole('heading', { name: 'Review' })).toBeInTheDocument();

    // The steps are same-URL history entries: the flow never navigates away.
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/main/);
  });

  it('takes Back from a reopened review to the donate step (#576 decision 11)', async () => {
    // A saved draft at review reopens at review — and Back goes to the donate
    // step, not out of the flow (today it leaves the flow).
    save(saved());
    renderAt();
    await screen.findByRole('heading', { name: 'Review' });
    // The reopened review lays its donate entry in effects; wait for the
    // handover to settle (its last write is a push).
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-nav', 'PUSH'));

    fireEvent.click(screen.getByRole('button', { name: 'history back' }));
    expect(await screen.findByRole('button', { name: /^Rewards\s*\$/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Review' })).toBeNull();
  });

  it('opens a draft saved at the old amount or browse steps at the donate step (#576 decision 11)', async () => {
    localStorage.setItem(
      'donation_draft_v1',
      JSON.stringify({ ...saved({ pendingToken: null }), lastStep: 'amount' }),
    );
    renderAt('/donate');
    expect(await screen.findByRole('button', { name: /^Rewards\s*\$/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Review' })).toBeNull();
  });

  it('shows "Poll votes start at $1.00." for a below-minimum poll vote (#76)', async () => {
    save(saved({ amountCents: 1000, lastStep: 'donate', tab: 'polls' }));
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 1000,
        options: [{ id: 'o1', label: 'Runner', votes_cents: 100 }],
      },
    ]);
    renderAt('/donate');
    fireEvent.change(await screen.findByPlaceholderText('0.00'), { target: { value: '0.50' } });
    expect(screen.getByText('Poll votes start at $1.00.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm this poll' })).toBeDisabled();
  });

  it('requires explicit reconfirmation of a corrected server plan, with no automatic second checkout', async () => {
    save(saved({ amountCents: 1000 }));
    const corrected = planPledge({
      pledge_amount_cents: 1000,
      selections: [],
      available_wallet_cents: 500,
    });
    vi.mocked(createPledge).mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          error: 'The pledge plan changed. Confirm the corrected review.',
          plan: corrected,
          items: [],
        },
      },
    });
    renderAt();
    fireEvent.click(await findPayButton());
    // One copy in the payment card and one beside the fixed pay button; the card's
    // is for desktop only, like the pay button beside it.
    const copies = await screen.findAllByRole('button', { name: 'Confirm corrected review' });
    expect(copies.map((copy) => !!copy.closest('.max-lg\\:hidden'))).toEqual([true, false]);
    expect(copies[1]!.closest('.lg\\:hidden')).not.toBeNull();
    expect(payButton()).toBeDisabled();
    expect(createPledge).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: 'Still confirming' },
    });
    expect(payButton()).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Confirm corrected review' })[1]!);
    expect(payButton()).toBeEnabled();
    const confirmed = payment({
      draft_id: 'draft-one',
      payment_state: 'READY',
      has_checkout: false,
      pledge_amount_cents: 1000,
      wallet_applied_cents: 500,
      new_money_cents: 500,
      plan: corrected,
    });
    vi.mocked(createPledge).mockResolvedValue(confirmed);
    vi.mocked(reconcilePledge).mockResolvedValue(confirmed);
    fireEvent.click(payButton());
    expect(await screen.findByRole('heading', { name: /Pending donation/ })).toBeInTheDocument();
    expect(createPledge).toHaveBeenLastCalledWith(
      expect.objectContaining({
        draft_id: 'draft-one',
        plan: corrected,
        pledge_amount_cents: 1000,
        items: [],
      }),
    );
    expect(localStorage.getItem('donation_draft_v1')).toContain('pending-one');
    await waitFor(() => expect(reconcilePledge).toHaveBeenCalledWith('pending-one'));
    expect(screen.getByText('Donation amount').parentElement).toHaveTextContent('$10.00');
    expect(screen.getByText('Wallet credit applied').parentElement).toHaveTextContent('$5.00');
    expect(screen.getByText('You pay').parentElement).toHaveTextContent('$5.00');
  });

  it('shows blocked-word validation without deleting the draft, and accepts Anonymous', async () => {
    save(saved());
    vi.mocked(createPledge).mockRejectedValue({
      response: { status: 400, data: { error: 'Entry contains blocked word: "blocked"' } },
    });
    renderAt();
    await waitFor(() => expect(payButton()).toBeEnabled());
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: 'blocked' },
    });
    fireEvent.click(payButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Entry contains blocked word');
    expect(createPledge).toHaveBeenCalledWith(
      expect.objectContaining({ display_name: undefined, comment: 'blocked' }),
    );
    expect(localStorage.getItem('donation_draft_v1')).toContain('blocked');
  });

  it('restores the last step and Channel from Navbar resume after leaving donate', async () => {
    save(
      saved({
        lastStep: 'donate',
        tab: 'targets',
        path: '/donate/marathon/main',
        eventSlug: 'marathon',
        amountCents: 2500,
      }),
    );
    vi.mocked(getPublicEvent).mockResolvedValue({
      id: 'e1',
      name: 'Marathon',
      slug: 'marathon',
      primary_channel_id: 'c1',
      theme: null,
      channels: [channel],
    });
    renderAt('/wallet');
    fireEvent.click(await screen.findByRole('link', { name: 'resume $25.00 donation' }));
    expect(await screen.findByRole('button', { name: /^Targets\s*\$/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await screen.findByText(/No active targets/)).toBeInTheDocument();
  });

  it.each(['rewards', 'polls', 'targets'] as const)(
    'redirects old %s links with their query to the matching free tab',
    async (tab) => {
      renderAt(`/${tab}?channel=c1&amount=3`);
      await choose();
      expect(poolTab(tabLabel[tab])).toHaveAttribute('aria-pressed', 'true');
    },
  );

  it('expires an editable draft 24 hours after its last edit, but not a pending payment', async () => {
    save(saved({ updatedAt: Date.now() - 24 * 60 * 60 * 1000 }));
    renderAt();
    expect(
      await screen.findByRole('button', { name: /^(Skip incentives|Review)/ }),
    ).toBeInTheDocument();
    // The page may already hold a fresh draft; the expired one is gone.
    expect(localStorage.getItem('donation_draft_v1') ?? '').not.toContain('draft-one');
  });

  it('expires an idle editable draft at its 24-hour deadline while the page remains open', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      save(saved({ lastStep: 'donate', updatedAt: Date.now() - 24 * 60 * 60 * 1000 + 1000 }));
      renderAt('/donate');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByRole('spinbutton', { name: 'Other amount ($)' })).toHaveValue(10);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(mainButton()).toBeInTheDocument();
      expect(localStorage.getItem('donation_draft_v1')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('resolves an expired local pending draft before ANY catalog repair and renders the immutable server message, name and amount', async () => {
    save(
      saved({
        updatedAt: Date.now() - 48 * 60 * 60 * 1000,
        amountCents: 1000,
        comment: 'Local comment',
        displayName: 'Local name',
        pendingToken: 'pending-one',
      }),
    );
    const pending = deferred<Pledge>();
    vi.mocked(reconcilePledge).mockReturnValue(pending.promise);
    renderAt('/donate?channel=c2&reward=deleted');
    expect(screen.getByText(/Checking payment before loading/)).toBeInTheDocument();
    expect(getRewards).not.toHaveBeenCalled();
    expect(getChannels).not.toHaveBeenCalled();
    await act(async () =>
      pending.resolve(
        payment({
          pledge_amount_cents: 2500,
          wallet_applied_cents: 0,
          new_money_cents: 2500,
          plan: planPledge({
            pledge_amount_cents: 2500,
            available_wallet_cents: null,
            selections: [],
          }),
        }),
      ),
    );
    expect(await screen.findByText('Display name: Server name')).toBeInTheDocument();
    expect(screen.getByText('Message: Server message')).toBeInTheDocument();
    expect(screen.getByText('Donation amount').parentElement).toHaveTextContent('$25.00');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(getRewards).not.toHaveBeenCalled();
    expect(localStorage.getItem('donation_draft_v1')).toContain('pending-one');
  });

  it('names row labels and the Stream in the pending review instead of raw ids (#FB-33150ba2)', async () => {
    save(saved({ pendingToken: 'pending-one' }));
    const pending = deferred<Pledge>();
    vi.mocked(reconcilePledge).mockReturnValue(pending.promise);
    renderAt('/donate');
    const plan = planPledge({
      pledge_amount_cents: 2500,
      available_wallet_cents: null,
      selections: [
        {
          kind: 'REWARD',
          target_id: '4e9b2308-5580-496b-a290-8ca74ac53232',
          amount_cents: 2500,
          insertion_order: 0,
          quantity: 1,
          unit_price_cents: 2500,
          reward_type: 'DIGITAL',
          variant_id: 'v-small',
        },
      ],
    });
    // The server stores the plan with display labels captured at plan time.
    const labeled = {
      ...plan,
      selections: plan.selections.map((s) => ({ ...s, label: 'Shirt · Small' })),
    };
    await act(async () =>
      pending.resolve(
        payment({ channel_id: 'c1', channel_name: 'Main', plan: labeled, comment: null }),
      ),
    );
    expect(await screen.findByText('Shirt · Small')).toBeInTheDocument();
    expect(screen.queryByText('4e9b2308-5580-496b-a290-8ca74ac53232')).not.toBeInTheDocument();
    expect(screen.getByText('Stream: Main')).toBeInTheDocument();
    // The read-only pending view always uses the generic target line: the API
    // returns the plan confirmed at checkout, not where the money went (#575).
    expect(screen.getByTestId('review-target-line')).toHaveTextContent(
      "Your donation also helps fund this stream's targets.",
    );
  });

  it('retains read-only review and blocks new checkout after a failed cancellation; only confirmed NON_PAYMENT permits editing', async () => {
    save(saved({ pendingToken: 'pending-one' }));
    vi.mocked(reconcilePledge).mockResolvedValue(payment({ can_continue: true }));
    vi.mocked(cancelPledge).mockRejectedValueOnce({
      response: { status: 409, data: { error: 'Still open', pledge: payment() } },
    });
    renderAt('/donate/marathon/main');
    fireEvent.click(await screen.findByRole('button', { name: /edit — cancel/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Still open');
    expect(screen.queryByRole('button', { name: /confirm & donate/i })).not.toBeInTheDocument();
    expect(getRewards).not.toHaveBeenCalled();
    expect(createPledge).not.toHaveBeenCalled();
    vi.mocked(cancelPledge).mockResolvedValue(
      payment({
        status: 'CANCELLED',
        payment_state: 'NON_PAYMENT',
        can_edit: true,
        read_only: false,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /edit — cancel/i }));
    expect(await screen.findByRole('textbox', { name: 'Message' })).toBeInTheDocument();
    expect(await screen.findByText(/No payment was taken/)).toBeInTheDocument();
    await waitFor(() => expect(payButton()).toBeEnabled());
    expect(localStorage.getItem('donation_draft_v1')).not.toContain('pending-one');
  });

  it('continues only the existing checkout through the continue API, without creating another pledge', async () => {
    save(saved({ pendingToken: 'pending-one' }));
    vi.mocked(reconcilePledge).mockResolvedValue(payment({ can_continue: true }));
    vi.mocked(continuePledge).mockResolvedValue(
      payment({ payment_state: 'PROCESSING', can_continue: false }),
    );
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Continue to payment' }));
    expect(await screen.findByText(/Editing and new checkout are blocked/)).toBeInTheDocument();
    expect(continuePledge).toHaveBeenCalledWith('pending-one');
    expect(createPledge).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Continue to payment' })).not.toBeInTheDocument();
  });

  it.each(['PROCESSING', 'UNKNOWN'] as const)(
    'does not permit a new checkout or Channel switch while %s',
    async (state) => {
      save(saved({ pendingToken: 'pending-one' }));
      vi.mocked(reconcilePledge).mockResolvedValue(payment({ payment_state: state }));
      renderAt();
      expect(await screen.findByText(/Editing and new checkout are blocked/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Stream \d+$/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /confirm & donate/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Continue to payment' })).not.toBeInTheDocument();
    },
  );

  it('keeps a pending token read-only on reconciliation errors, rather than repairing or expiring it locally', async () => {
    save(saved({ pendingToken: 'pending-one' }));
    vi.mocked(reconcilePledge).mockRejectedValue(new Error('offline'));
    renderAt();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Editing and new checkout are blocked',
    );
    expect(getRewards).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(localStorage.getItem('donation_draft_v1')).toContain('pending-one');
  });

  it('clears only a matching FULFILLED draft and shows confirmation once when resuming', async () => {
    save(saved({ amountCents: 1000, pendingToken: 'pending-one' }));
    vi.mocked(reconcilePledge).mockResolvedValue(
      payment({
        pledge_amount_cents: 2500,
        wallet_applied_cents: 0,
        new_money_cents: 2500,
        plan: planPledge({
          pledge_amount_cents: 2500,
          available_wallet_cents: null,
          selections: [],
        }),
        status: 'FULFILLED',
        payment_state: 'FULFILLED',
      }),
    );
    const flow = renderAt();
    expect(await screen.findByText('Your $25.00 donation went through.')).toBeInTheDocument();
    expect(localStorage.getItem('donation_draft_v1')).toBeNull();
    expect(localStorage.getItem('donor_session_active')).toBeNull();
    // The confirmation shows once and stays while the donor works on this
    // page (#576: / is the flow, so "resuming" is re-entering it).
    fireEvent.click(poolTab('Polls'));
    expect(screen.getByText('Your $25.00 donation went through.')).toBeInTheDocument();
    // Resuming the flow fresh shows it no more — the confirmation is shown
    // once (#576: / is the flow too, so "leaving" unmounts it).
    flow.unmount();
    renderAt();
    expect(
      await screen.findByRole('button', { name: /^(Skip incentives|Review)/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Your $25.00 donation went through.')).not.toBeInTheDocument();
  });

  it.each(['PAYMENT_REVIEW', 'LEGACY_PAID'] as const)(
    'preserves the draft and distinguishes %s from original fulfillment',
    async (state) => {
      save(saved({ pendingToken: 'pending-one' }));
      vi.mocked(reconcilePledge).mockResolvedValue(
        state === 'LEGACY_PAID'
          ? {
              ...payment(),
              format: 'LEGACY',
              total_cents: 1000,
              top_up_cents: 0,
              payment_state: state,
              status: 'EXPIRED',
            }
          : payment({ payment_state: state, status: state, admin_review_required: true }),
      );
      renderAt();
      expect(await screen.findByText(/original incentives were not fulfilled/)).toBeInTheDocument();
      expect(localStorage.getItem('donation_draft_v1')).toContain('pending-one');
      expect(screen.queryByText(/donation went through/)).not.toBeInTheDocument();
    },
  );

  it('ignores a late fulfilled response after a newer draft or pending token arrives from another tab', async () => {
    save(saved({ pendingToken: 'pending-one' }));
    const old = deferred<Pledge>();
    vi.mocked(reconcilePledge)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue(
        payment({
          draft_id: 'draft-two',
          pledge_token: 'pending-two',
          comment: 'New server message',
        }),
      );
    renderAt();
    externalDraft(
      saved({ id: 'draft-two', updatedAt: Date.now() + 10, pendingToken: 'pending-two' }),
    );
    expect(await screen.findByText('Message: New server message')).toBeInTheDocument();
    await act(async () =>
      old.resolve(payment({ status: 'FULFILLED', payment_state: 'FULFILLED' })),
    );
    expect(localStorage.getItem('donation_draft_v1')).toContain('draft-two');
    expect(screen.getByText('Message: New server message')).toBeInTheDocument();
    expect(screen.queryByText(/donation went through/)).not.toBeInTheDocument();
  });

  it('does not let a delayed initial OPEN reconciliation overwrite a later cancellation outcome', async () => {
    save(saved());
    const pending = payment({
      pledge_amount_cents: 1000,
      wallet_applied_cents: 0,
      new_money_cents: 1000,
      plan: planPledge({
        pledge_amount_cents: 1000,
        available_wallet_cents: null,
        selections: [],
      }),
    });
    vi.mocked(createPledge).mockResolvedValue(pending);
    const initial = deferred<Pledge>();
    vi.mocked(reconcilePledge).mockReturnValue(initial.promise);
    vi.mocked(cancelPledge).mockResolvedValue({ ...pending, payment_state: 'PROCESSING' });
    renderAt();
    await waitFor(() => expect(payButton()).toBeEnabled());
    fireEvent.click(payButton());
    await screen.findByRole('heading', { name: /Pending donation/ });
    expect(screen.getByText('Donation amount').parentElement).toHaveTextContent('$10.00');
    // No credit applied: the wallet rows stay away (#575 decision 6).
    expect(screen.queryByText('Wallet credit applied')).not.toBeInTheDocument();
    expect(screen.queryByText('You pay')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /edit — cancel/i }));
    expect(await screen.findByText(/Editing and new checkout are blocked/)).toBeInTheDocument();
    await act(async () => initial.resolve({ ...pending, can_continue: true }));
    expect(screen.getByText(/Editing and new checkout are blocked/)).toBeInTheDocument();
    expect(screen.getByText('Donation amount').parentElement).toHaveTextContent('$10.00');
    expect(screen.queryByRole('button', { name: 'Continue to payment' })).not.toBeInTheDocument();
  });

  it('sign-out invalidates deferred create results and never cancels a server payment', async () => {
    save(saved());
    const create = deferred<PledgeResult>();
    vi.mocked(createPledge).mockReturnValue(create.promise);
    renderAt();
    await waitFor(() => expect(payButton()).toBeEnabled());
    fireEvent.click(payButton());
    localStorage.removeItem('donor_session_active');
    fireEvent(window, new Event('donor-token-changed'));
    await act(async () => create.resolve(payment()));
    expect(localStorage.getItem('donation_draft_v1')).toBeNull();
    expect(
      await screen.findByRole('button', { name: /^(Skip incentives|Review)/ }),
    ).toBeInTheDocument();
    expect(cancelPledge).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: /Pending donation/ })).not.toBeInTheDocument();
  });

  it('sign-out does not allow a late reconcile response to restore or fulfill the deleted draft', async () => {
    save(saved({ pendingToken: 'pending-one' }));
    const old = deferred<Pledge>();
    vi.mocked(reconcilePledge).mockReturnValue(old.promise);
    renderAt();
    fireEvent(window, new Event('donor-token-changed'));
    await act(async () =>
      old.resolve(payment({ status: 'FULFILLED', payment_state: 'FULFILLED' })),
    );
    expect(localStorage.getItem('donation_draft_v1')).toBeNull();
    expect(
      await screen.findByRole('button', { name: /^(Skip incentives|Review)/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/donation went through/)).not.toBeInTheDocument();
    expect(cancelPledge).not.toHaveBeenCalled();
  });

  it('clears the matching local pending draft on the payment return without auto-authentication', async () => {
    save(saved({ pendingToken: 'pending-one' }));
    // The provider check remains unresolved; the routed return confirms payment.
    vi.mocked(reconcilePledge).mockReturnValue(new Promise(() => {}));
    vi.mocked(getPledge).mockResolvedValue(
      payment({ status: 'FULFILLED', payment_state: 'FULFILLED' }),
    );
    renderAt('/pledge/pending-one');
    expect(await screen.findByText(/Your donation has been fulfilled/)).toBeInTheDocument();
    expect(localStorage.getItem('donation_draft_v1')).toBeNull();
    expect(localStorage.getItem('donor_session_active')).toBeNull();
  });

  it('repairs every unavailable editable selection on load, reduces stock, uses current prices and never raises the amount', async () => {
    save(
      saved({
        amountCents: 1000,
        selections: [
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'r1',
            label: 'Digital Reward',
            amount_cents: 1500,
            quantity: 3,
            insertion_order: 0,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
            channel_id: null,
          },
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'sold',
            label: 'Sold reward',
            amount_cents: 500,
            insertion_order: 1,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'deleted',
            label: 'Deleted reward',
            amount_cents: 500,
            insertion_order: 2,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
          {
            kind: 'POLL_VOTE',
            variant_id: null,
            target_id: 'reject',
            poll_id: 'p1',
            label: 'Rejected option',
            amount_cents: 500,
            insertion_order: 3,
          },
          {
            kind: 'POLL_VOTE',
            variant_id: null,
            target_id: 'missing',
            poll_id: 'p1',
            label: 'Deleted option',
            amount_cents: 500,
            insertion_order: 4,
          },
          {
            kind: 'POLL_CUSTOM',
            variant_id: null,
            target_id: 'closed',
            poll_id: 'closed',
            label: 'Ended poll',
            amount_cents: 500,
            insertion_order: 5,
          },
          {
            kind: 'TARGET',
            variant_id: null,
            target_id: 'g1',
            label: 'Completed target',
            amount_cents: 500,
            insertion_order: 6,
          },
          {
            kind: 'TARGET',
            variant_id: null,
            target_id: 'missing',
            label: 'Deleted target',
            amount_cents: 500,
            insertion_order: 7,
          },
        ],
      }),
    );
    vi.mocked(getRewards).mockResolvedValue([
      { ...reward, cost_cents: 1500, quantity_total: 2, quantity_claimed: 0 },
      { ...reward, id: 'sold', title: 'Sold reward', quantity_claimed: 5 },
    ]);
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        options: [{ id: 'reject', label: 'Rejected option', status: 'REJECTED', votes_cents: 0 }],
        total_votes_cents: 0,
      },
      {
        event_id: 'e1',
        id: 'closed',
        title: 'Ended poll',
        ends_at: '2000-01-01',
        options: [],
        total_votes_cents: 0,
      },
    ]);
    vi.mocked(getTargets).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'g1',
        title: 'Completed target',
        current_cents: 500,
        target_cents: 500,
        is_complete: true,
      },
    ]);
    renderAt();
    expect(await screen.findByText('Digital Reward: quantity reduced to 2')).toBeInTheDocument();
    expect(screen.getByText('Digital Reward: current price/type applied')).toBeInTheDocument();
    expect(screen.getByText('Sold reward: Sold out')).toBeInTheDocument();
    expect(screen.getByText('Deleted reward: No longer available')).toBeInTheDocument();
    expect(screen.getByText('Rejected option: Option rejected or deleted')).toBeInTheDocument();
    expect(screen.getByText('Deleted option: Option rejected or deleted')).toBeInTheDocument();
    expect(screen.getByText('Ended poll: Poll closed or deleted')).toBeInTheDocument();
    expect(screen.getByText('Completed target: Target closed or deleted')).toBeInTheDocument();
    expect(screen.getByText('Deleted target: Target closed or deleted')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Rewards review' })).toHaveTextContent(
      '2× Digital Reward$30.00',
    );
    expect(screen.getByText('Donation amount').parentElement).toHaveTextContent('$10.00');
    // The repair never raises the amount; the over-budget pay slot is the
    // one-click raise (#576 decision 11).
    expect(screen.queryByRole('button', { name: /confirm & donate/i })).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: /raise my donation to \$30\.00/i })[0],
    ).toBeEnabled();
  });

  it('drops an unavailable Channel own item but keeps shared items and amount, reopening the picker even on its saved slug path', async () => {
    save(
      saved({
        amountCents: 1000,
        path: '/donate/marathon/main',
        eventSlug: 'marathon',
        selections: [
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'own',
            label: 'Own item',
            channel_id: 'c1',
            amount_cents: 500,
            insertion_order: 0,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'r1',
            label: 'Digital Reward',
            channel_id: null,
            amount_cents: 500,
            insertion_order: 1,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
        ],
      }),
    );
    vi.mocked(getRewards).mockResolvedValue([reward]);
    vi.mocked(getChannels).mockResolvedValue([
      { ...channel, id: 'c2', name: 'Side', slug: 'side' },
      { ...channel, id: 'c3', name: 'Third', slug: 'third' },
    ]);
    vi.mocked(getPublicEvent).mockResolvedValue({
      id: 'e1',
      name: 'Marathon',
      slug: 'marathon',
      primary_channel_id: 'c2',
      theme: null,
      channels: [
        { ...channel, id: 'c2', slug: 'side' },
        { ...channel, id: 'c3', slug: 'third' },
      ],
    });
    renderAt('/donate/marathon/main');
    expect(await screen.findByText(/Stream is no longer available/)).toBeInTheDocument();
    // The donor is back on the donate step, where the Stream picker is.
    expect(await screen.findByRole('button', { name: 'Stream 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /confirm & donate/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('donate-bottom-bar')).toHaveTextContent('$10.00');
    const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
    expect(draft).toMatchObject({ amountCents: 1000, channelId: null });
    expect(draft.selections.map((s: { target_id: string }) => s.target_id)).toEqual(['r1']);
  });

  it('keeps Channel-switch confirmation and shared selections while dropping only the old Channel items', async () => {
    save(
      saved({
        amountCents: 1000,
        lastStep: 'donate',
        selections: [
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'own',
            channel_id: 'c1',
            label: 'Own item',
            amount_cents: 500,
            insertion_order: 0,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'r1',
            channel_id: null,
            label: 'Digital Reward',
            amount_cents: 500,
            insertion_order: 1,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
        ],
      }),
    );
    vi.mocked(getRewards).mockResolvedValue([
      reward,
      { ...reward, id: 'own', title: 'Own item', channel_id: 'c1' },
    ]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c2', name: 'Side', slug: 'side' },
    ]);
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Stream 2' }));
    expect(
      await screen.findByText(/Shared selections and your donation amount stay/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Own item')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stream 2' }));
    fireEvent.click(screen.getByRole('button', { name: /switch & clear/i }));
    expect(screen.queryByText('Own item')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Increase quantity' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Other amount ($)' })).toHaveValue(10);
  });

  it('moves the Stream the donor picks into the URL, for a refresh and a copied link (#400)', async () => {
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c2', name: 'Side', slug: 'side' },
    ]);
    vi.mocked(getPublicEvent).mockResolvedValue({
      ...publicEvent,
      channels: [channel, { ...channel, id: 'c2', slug: 'side' }],
    });
    renderAt('/donate/marathon/main');

    fireEvent.click(await screen.findByRole('button', { name: 'Stream 2' }));

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/side$/),
    );
  });

  it('moves the Stream picked on bare /donate into the URL, replacing the entry (#574)', async () => {
    const twoChannels = [channel, { ...channel, id: 'c2', name: 'Side', slug: 'side' }];
    vi.mocked(getChannels).mockResolvedValue(twoChannels);
    vi.mocked(getPublicEvents).mockResolvedValue([{ ...publicEvent, channels: twoChannels }]);
    vi.mocked(getPublicEvent).mockResolvedValue({ ...publicEvent, channels: twoChannels });
    renderAt('/donate');

    fireEvent.click(await screen.findByRole('button', { name: 'Stream 2' }));

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/side$/),
    );
    // `replace`, never `push` — Back must not walk through every Stream pick.
    expect(screen.getByTestId('location')).toHaveAttribute('data-nav', 'REPLACE');
    // The selected Stream's ink on the accent fill is the CTA ink in every
    // theme — the #529 contrast finding, the same rule as the category switch.
    expect(screen.getByRole('button', { name: 'Stream 2' }).style.getPropertyValue('color')).toBe(
      'var(--cta-text)',
    );
  });

  it('keeps an amount typed before the Stream pick through the URL change (#574)', async () => {
    // /donate and /donate/:eventSlug/:channelSlug used to remount the flow,
    // dropping the typed-but-unconfirmed amount back to the draft amount.
    const twoChannels = [channel, { ...channel, id: 'c2', name: 'Side', slug: 'side' }];
    vi.mocked(getChannels).mockResolvedValue(twoChannels);
    vi.mocked(getPublicEvents).mockResolvedValue([{ ...publicEvent, channels: twoChannels }]);
    vi.mocked(getPublicEvent).mockResolvedValue({ ...publicEvent, channels: twoChannels });
    renderAt('/donate');
    const input = await screen.findByRole('spinbutton');
    fireEvent.change(input, { target: { value: '15' } });

    fireEvent.click(screen.getByRole('button', { name: 'Stream 1' }));

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/main$/),
    );
    expect(screen.getByRole('spinbutton')).toHaveValue(15);
  });

  it('drops the share icons beside the Stream buttons and keeps the incentive ones (#574)', async () => {
    vi.mocked(getRewards).mockResolvedValue([reward]);
    renderAt();
    await choose();
    // jsdom does no layout: the stream icons are gone from the picker, and
    // the per-incentive icons (rewards, polls, targets) are untouched — they
    // live in the incentive lists, which this change does not touch.
    expect(screen.queryByTitle(/^copy a link to donate to stream/i)).not.toBeInTheDocument();
    expect(
      screen.getByTitle('Copy a link that starts a donation with this reward selected'),
    ).toBeInTheDocument();
  });

  it('keeps the URL on the Channel in use until a Stream switch is confirmed (#400)', async () => {
    save(
      saved({
        lastStep: 'donate',
        selections: [
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'own',
            channel_id: 'c1',
            label: 'Own item',
            amount_cents: 500,
            insertion_order: 0,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
        ],
      }),
    );
    vi.mocked(getRewards).mockResolvedValue([
      reward,
      { ...reward, id: 'own', title: 'Own item', channel_id: 'c1' },
    ]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c2', name: 'Side', slug: 'side' },
    ]);
    vi.mocked(getPublicEvent).mockResolvedValue({
      ...publicEvent,
      channels: [channel, { ...channel, id: 'c2', slug: 'side' }],
    });
    renderAt('/donate/marathon/main');

    fireEvent.click(await screen.findByRole('button', { name: 'Stream 2' }));
    expect(
      await screen.findByText(/Shared selections and your donation amount stay/),
    ).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/main$/);

    // A cancelled switch leaves the URL on the Channel the donor keeps.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/main$/);

    fireEvent.click(screen.getByRole('button', { name: 'Stream 2' }));
    fireEvent.click(screen.getByRole('button', { name: /switch & clear/i }));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/side$/),
    );
  });

  it('offers only the bound Event Channels and incentives in the flow (ADR-0012, #399)', async () => {
    save(
      saved({
        amountCents: 1000,
        lastStep: 'donate',
        selections: [
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'r1',
            channel_id: null,
            label: 'Digital Reward',
            amount_cents: 500,
            insertion_order: 0,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
        ],
      }),
    );
    vi.mocked(getRewards).mockResolvedValue([
      reward,
      { ...reward, id: 'elsewhere', title: 'Other Event reward', event_id: 'e2' },
    ]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c3', name: 'Other Event', slug: 'other', event_id: 'e2' },
    ]);
    renderAt();
    const rewardsSection = await screen.findByRole('region', { name: 'Rewards' });
    expect(await within(rewardsSection).findByText('Digital Reward')).toBeInTheDocument();
    expect(screen.queryByText('Other Event reward')).not.toBeInTheDocument();
    // One bound Stream: its picker is hidden (#576 decision 2).
    expect(screen.queryByRole('button', { name: 'Stream 1' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stream 2' })).not.toBeInTheDocument();
  });

  it('repairs at review when a previously displayed target closes, and retains permalink prefill', async () => {
    vi.mocked(getTargets).mockResolvedValue([
      { event_id: 'e1', id: 'g1', title: 'Glitch run', current_cents: 0, target_cents: 10000 },
    ]);
    renderAt('/targets?target=g1&amount=3&channel=c1');
    await choose();
    expect(await screen.findByRole('button', { name: 'Remove' })).toBeInTheDocument();
    vi.mocked(getTargets).mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: 'Review →' }));
    expect(await screen.findByText('Glitch run: Target closed or deleted')).toBeInTheDocument();
    expect(screen.getByText('Donation amount').parentElement).toHaveTextContent('$10.00');
    // The only pick was removed: with no picks there is no Targets section.
    expect(screen.queryByRole('region', { name: 'Targets review' })).not.toBeInTheDocument();
  });

  it('prefills a share link variant as its own draft pledge line (#67)', async () => {
    vi.mocked(getRewards).mockResolvedValue([variantReward]);
    renderAt('/donate?channel=c1&reward=rv&variant=size%3DLarge');
    await choose();
    await waitFor(() => {
      const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
      expect(draft.selections).toMatchObject([
        { kind: 'REWARD', target_id: 'rv', variant_id: 'v-large', label: 'T-shirt · Large' },
      ]);
    });
  });

  it('never prefills a variant reward without a variant; the option picker is opened instead (#67)', async () => {
    vi.mocked(getRewards).mockResolvedValue([variantReward]);
    renderAt('/donate?channel=c1&reward=rv');
    await choose();
    expect(
      await screen.findByText('Choose an option for that reward, then add it.'),
    ).toBeInTheDocument();
    // The picker is on the reward card; no variant-less line is created.
    expect(await screen.findByLabelText('T-shirt option')).toBeInTheDocument();
    const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
    expect(draft.selections).toEqual([]);
  });

  it('drops a saved variant-less line once its reward has variants, asking for an option (#67)', async () => {
    save(
      saved({
        selections: [
          {
            kind: 'REWARD',
            target_id: 'rv',
            variant_id: null,
            label: 'T-shirt',
            amount_cents: 3000,
            quantity: 1,
            insertion_order: 0,
            unit_price_cents: 3000,
            reward_type: 'DIGITAL',
          },
        ],
      }),
    );
    vi.mocked(getRewards).mockResolvedValue([variantReward]);
    renderAt();
    expect(await screen.findByText('T-shirt: Choose an option')).toBeInTheDocument();
    await waitFor(() => {
      const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
      expect(draft.selections).toEqual([]);
    });
  });

  it("clamps a draft line to the donor's remaining per-account allowance (#67)", async () => {
    save(
      saved({
        selections: [
          {
            kind: 'REWARD',
            target_id: 'r1',
            variant_id: null,
            label: 'Digital Reward',
            amount_cents: 3000,
            quantity: 3,
            insertion_order: 0,
            unit_price_cents: 1000,
            reward_type: 'DIGITAL',
          },
        ],
      }),
    );
    vi.mocked(getRewards).mockResolvedValue([
      {
        ...reward,
        cost_cents: 1000,
        quantity_total: null,
        quantity_claimed: 0,
        max_per_account: 2,
        remaining_per_account: 1,
      },
    ]);
    renderAt();
    // Stock is unlimited; the clamp comes from the per-account allowance.
    expect(await screen.findByText('Digital Reward: quantity reduced to 1')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Rewards review' })).toHaveTextContent(
      'Digital Reward$10.00',
    );
  });

  it('clamps sibling variant lines to the shared stock, not each line alone (#67)', async () => {
    const line = (variant_id: string, label: string, order: number) => ({
      kind: 'REWARD' as const,
      target_id: 'rv',
      variant_id,
      label,
      amount_cents: 2000,
      quantity: 4,
      insertion_order: order,
      unit_price_cents: 500,
      reward_type: 'DIGITAL',
    });
    save(
      saved({
        selections: [line('v-large', 'T-shirt · Large', 0), line('v-small', 'T-shirt · Small', 1)],
      }),
    );
    vi.mocked(getRewards).mockResolvedValue([
      { ...variantReward, quantity_total: 5, quantity_claimed: 0 },
    ]);
    renderAt();
    expect(await screen.findByText('T-shirt · Small: quantity reduced to 1')).toBeInTheDocument();
    await waitFor(() => {
      const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
      expect(draft.selections.map((i: { quantity: number }) => i.quantity)).toEqual([4, 1]);
    });
  });

  it('blocks payment when authenticated Wallet availability cannot be refreshed, and permits it after a successful retry', async () => {
    localStorage.setItem('donor_session_active', '1');
    save(saved({ amountCents: 1000 }));
    vi.mocked(getDonor).mockRejectedValue(new Error('offline'));
    renderAt();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not refresh the review');
    expect(payButton()).toBeDisabled();
    vi.mocked(getDonor).mockResolvedValue({
      id: 'donor',
      email: 'owner@example.com',
      balance_remaining: 500,
      total_donated: 1000,
      donations: [],
      reward_claims: [],
      poll_votes: [],
      fund_contributions: [],
      custom_entries: [],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh review' }));
    await waitFor(() => expect(payButton()).toBeEnabled());
  });

  it('does not treat a queued old deletion as deletion of the newer durable draft', async () => {
    const d = saved({ lastStep: 'donate' });
    save(d);
    renderAt();
    await screen.findByRole('button', { name: /^Rewards\s*\$/ });
    externalDraft({ ...d, amountCents: 5000, updatedAt: d.updatedAt + 100 });
    fireEvent(
      window,
      new StorageEvent('storage', {
        key: 'donation_draft_v1',
        newValue: null,
        storageArea: localStorage,
      }),
    );
    expect(screen.getByRole('spinbutton', { name: 'Other amount ($)' })).toHaveValue(50);
  });

  it('refreshes the session epoch on cross-tab sign-in and ignores a pre-sign-in create reply', async () => {
    save(saved());
    const old = deferred<PledgeResult>();
    vi.mocked(createPledge).mockReturnValue(old.promise);
    renderAt();
    await waitFor(() => expect(payButton()).toBeEnabled());
    fireEvent.click(payButton());
    localStorage.setItem('donor_session_active', '1');
    fireEvent(
      window,
      new StorageEvent('storage', {
        key: 'donor_session_active',
        newValue: '1',
        storageArea: localStorage,
      }),
    );
    await act(async () => old.resolve(payment()));
    expect(localStorage.getItem('donation_draft_v1')).not.toContain('pending-one');
    expect(screen.queryByRole('heading', { name: /Pending donation/ })).not.toBeInTheDocument();
  });

  it('uses the last edit across tabs, ignoring older changes and accepting deletion', async () => {
    const d = saved({ lastStep: 'donate' });
    save(d);
    renderAt();
    await screen.findByRole('button', { name: /^Rewards\s*\$/ });
    externalDraft({ ...d, updatedAt: d.updatedAt + 100, amountCents: 5000 });
    await waitFor(() =>
      expect(screen.getByRole('spinbutton', { name: 'Other amount ($)' })).toHaveValue(50),
    );
    externalDraft({ ...d, updatedAt: d.updatedAt + 1, amountCents: 500 });
    expect(screen.getByRole('spinbutton', { name: 'Other amount ($)' })).toHaveValue(50);
    expect(localStorage.getItem('donation_draft_v1')).toContain('5000');
    externalDraft(null);
    expect(
      await screen.findByRole('button', { name: /^(Skip incentives|Review)/ }),
    ).toBeInTheDocument();
  });

  it('redirects a legacy channel link to its pinned Channel URL (#400)', async () => {
    renderAt('/donate?channel=c1');
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/donate/marathon/main'),
    );
    // The pinned URL preselects the Channel: no Channel choice is asked.
    await waitFor(() => expect(mainButton()).toBeEnabled());
    expect(screen.queryByText(PICK_A_STREAM)).not.toBeInTheDocument();
  });

  it('redirects a legacy reward link to its pinned Event URL with its selection (#400)', async () => {
    renderAt('/donate?reward=rv&variant=size%3DLarge');
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/donate/marathon?reward=rv&variant=size%3DLarge',
      ),
    );
  });

  it('redirects legacy /polls and /targets page links to their pinned Event URL (#400)', async () => {
    const polls = renderAt('/polls?poll=p1');
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/donate/marathon?poll=p1&tab=polls',
      ),
    );
    polls.unmount();
    renderAt('/targets?target=g1&amount=3');
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/donate/marathon?target=g1&amount=3&tab=targets',
      ),
    );
  });

  it('pins a target-less legacy link to the session-bound Event (#400)', async () => {
    sessionStorage.setItem('donation_event_v1', 'e1');
    renderAt('/donate?tab=rewards');
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/donate/marathon?tab=rewards'),
    );
  });

  it('pins a target-less legacy link to the sole active Event (#400)', async () => {
    renderAt('/donate?tab=rewards');
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/donate/marathon?tab=rewards'),
    );
  });

  it('pins a target-less legacy link to the sole active Event when the session binding is stale (#400)', async () => {
    sessionStorage.setItem('donation_event_v1', 'gone');
    renderAt('/donate?tab=rewards');
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/donate/marathon?tab=rewards'),
    );
  });

  it('keeps the Event choice for a target-less link with 2+ active Events (#400)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    renderAt('/donate?tab=rewards');
    expect(await screen.findByText('Choose an event to donate to')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/donate?tab=rewards');
  });

  it('names the dead Event of a stale link and offers the active one (#400)', async () => {
    vi.mocked(lookupOwningEvent).mockResolvedValue({
      kind: 'reward',
      id: 'stale',
      event: { id: 'e9', name: 'Winter 2025', slug: 'winter-2025', is_active: false },
    });
    renderAt('/donate?reward=stale');
    expect(
      await screen.findByText(
        'That reward belongs to Winter 2025, which is not open for donations.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Donate to Marathon' })).toHaveAttribute(
      'href',
      '/donate/marathon',
    );
    expect(screen.getByRole('link', { name: 'Back to donations' })).toHaveAttribute(
      'href',
      '/donate',
    );
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });

  it('keeps the not-open error for an unknown event slug (#400)', async () => {
    vi.mocked(getPublicEvent).mockRejectedValue(new Error('Not found'));
    renderAt('/donate/nope');
    expect(await screen.findByText("That event isn't open for donations.")).toBeInTheDocument();
  });

  it('shows the Stream choice on an event-level link instead of guessing (#400)', async () => {
    const twoChannels = [
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
      { ...channel, id: 'c4', name: 'Bonus', slug: 'bonus', event_id: 'e2' },
    ];
    vi.mocked(getPublicEvent).mockResolvedValue({ ...winterEvent, channels: twoChannels });
    vi.mocked(getChannels).mockResolvedValue(twoChannels);
    renderAt('/donate/winter-blast');
    expect(await screen.findByRole('button', { name: 'Stream 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stream 2' })).toBeInTheDocument();
    expect(screen.getByText(PICK_A_STREAM)).toBeInTheDocument();
    // With no Channel chosen there is no review action (#576 decision 14).
    expect(
      screen.queryByRole('button', { name: /^(Skip incentives|Review)/ }),
    ).not.toBeInTheDocument();
  });

  it('auto-selects the only Stream on an event-level pinned link', async () => {
    renderAt('/donate/marathon');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^(Skip incentives|Review)/ })).toBeEnabled(),
    );
    expect(screen.queryByText(PICK_A_STREAM)).not.toBeInTheDocument();
  });

  it('preselects the channel on a pinned channel URL (#400)', async () => {
    const twoChannels = [
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
      { ...channel, id: 'c4', name: 'Bonus', slug: 'bonus', event_id: 'e2' },
    ];
    vi.mocked(getPublicEvent).mockResolvedValue({ ...winterEvent, channels: twoChannels });
    vi.mocked(getChannels).mockResolvedValue(twoChannels);
    renderAt('/donate/winter-blast/bonus');
    await waitFor(() => {
      const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
      expect(draft.channelId).toBe('c4');
    });
  });

  it('drops shared and Channel selections alike on an Event switch, keeping amount and donor identity (#403)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
    ]);
    vi.mocked(getRewards).mockResolvedValue([
      reward,
      { ...reward, id: 'own', title: 'Own item', channel_id: 'c1' },
    ]);
    save(
      saved({
        amountCents: 1000,
        lastStep: 'review',
        displayName: 'Reader',
        comment: 'GL HF',
        selections: [
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'r1',
            channel_id: null,
            label: 'Digital Reward',
            amount_cents: 500,
            insertion_order: 0,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'own',
            channel_id: 'c1',
            label: 'Own item',
            amount_cents: 500,
            insertion_order: 1,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
        ],
      }),
    );
    const onBound = vi.fn();
    window.addEventListener('dono:bound-event', onBound);
    try {
      renderAt('/donate');
      // Drop-on-switch is observable: both lines are in the review before it.
      const before = await screen.findByRole('region', { name: 'Rewards review' });
      expect(before).toHaveTextContent('Digital Reward');
      expect(before).toHaveTextContent('Own item');
      // The Event and the amount are edited on the donate step.
      fireEvent.click(screen.getByRole('button', { name: /Edit amount or incentives/ }));
      expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
      // The saved Stream pinned the URL, which bound its Event.
      onBound.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'Change event' }));
      fireEvent.click(await screen.findByRole('button', { name: /Winter Blast/ }));
      // Changing Event warns first, then drops the picks (#576 decision 7).
      expect(await screen.findByRole('heading', { name: 'Switch event?' })).toBeInTheDocument();
      expect(
        screen.getByText(
          'Switching to Winter Blast removes your picks from Marathon. Your donation amount stays.',
        ),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /switch & clear those picks/i }));
      // Exactly one notice, naming the old Event.
      expect(await screen.findAllByText('Selections from Marathon were removed.')).toHaveLength(1);
      expect(screen.getAllByText(/were removed/)).toHaveLength(1);
      expect(screen.getByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
      // The bound-Event seam follows the switch (#399/#402 contract).
      expect(sessionStorage.getItem('donation_event_v1')).toBe('e2');
      expect(onBound).toHaveBeenCalledTimes(1);
      // Amount and donor identity kept.
      expect(screen.getByTestId('donate-bottom-bar')).toHaveTextContent('$10.00');
      // Channel and every selection dropped — shared ones too (ADR-0012).
      expect(screen.queryByText(/Digital Reward|Own item/)).not.toBeInTheDocument();
      // The switch lands on the pinned URL, where the new Event's only stream
      // is preselected (#400); the old Event's Channel is still dropped. One
      // Stream is no choice, so its picker is hidden (#576 decision 2).
      expect(screen.queryByRole('button', { name: 'Stream 1' })).not.toBeInTheDocument();
      expect(screen.queryByText(PICK_A_STREAM)).not.toBeInTheDocument();
      const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
      expect(draft.selections).toEqual([]);
      expect(draft.channelId).toBe('c3');
      expect(draft.amountCents).toBe(1000);
      expect(draft.displayName).toBe('Reader');
      // The message is not tied to an Event: it carries over too.
      expect(draft.comment).toBe('GL HF');
      fireEvent.click(await screen.findByRole('button', { name: /^Skip incentives/ }));
      expect(await screen.findByRole('textbox', { name: 'Display name' })).toHaveValue('Reader');
      expect(screen.getByRole('textbox', { name: /^Email address/ })).toHaveValue(
        'donor@example.com',
      );
      expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('GL HF');
    } finally {
      window.removeEventListener('dono:bound-event', onBound);
    }
  });

  it('keeps the bound Event when a switch is refused mid-operation (#403)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
    ]);
    vi.mocked(getRewards).mockResolvedValue([reward]);
    const d = saved({
      lastStep: 'donate',
      selections: [
        {
          kind: 'REWARD',
          variant_id: null,
          target_id: 'r1',
          channel_id: null,
          label: 'Digital Reward',
          amount_cents: 500,
          insertion_order: 0,
          unit_price_cents: 500,
          reward_type: 'DIGITAL',
        },
      ],
    });
    save(d);
    const onBound = vi.fn();
    window.addEventListener('dono:bound-event', onBound);
    try {
      renderAt('/donate');
      expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Change event' })).toBeEnabled(),
      );
      // The saved Stream pins the URL, which binds its Event.
      await waitFor(() => expect(onBound).toHaveBeenCalled());
      onBound.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'Change event' }));
      // A cross-tab revision starts a catalog refresh that stays in flight.
      const refresh = deferred<Reward[]>();
      vi.mocked(getRewards).mockReturnValueOnce(refresh.promise);
      externalDraft({ ...d, updatedAt: d.updatedAt + 100 });
      await waitFor(() => expect(getRewards).toHaveBeenCalledTimes(2));
      fireEvent.click(screen.getByRole('button', { name: /Winter Blast/ }));
      // The warning comes first when there are picks to drop (#576 decision 7).
      fireEvent.click(await screen.findByRole('button', { name: /switch & clear those picks/i }));
      // Refused: no pick, no binding, no theme announcement, draft untouched.
      expect(screen.getByText('Choose an event to donate to')).toBeInTheDocument();
      expect(sessionStorage.getItem('donation_event_v1')).toBe('e1');
      expect(onBound).not.toHaveBeenCalled();
      expect(screen.queryByText(/were removed/)).not.toBeInTheDocument();
      expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).channelId).toBe('c1');
      await act(async () => refresh.resolve([reward]));
      fireEvent.click(screen.getByRole('button', { name: /Winter Blast/ }));
      fireEvent.click(await screen.findByRole('button', { name: /switch & clear those picks/i }));
      expect(await screen.findByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
      expect(sessionStorage.getItem('donation_event_v1')).toBe('e2');
      expect(onBound).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('dono:bound-event', onBound);
    }
  });

  it('pins the URL on a Change event switch and leaves it unchanged on a refused switch (#400/#403)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
    ]);
    vi.mocked(getRewards).mockResolvedValue([reward]);
    const d = saved({ lastStep: 'donate' });
    save(d);
    renderAt('/donate');
    expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Change event' })).toBeEnabled());
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/main$/),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Change event' }));
    // A cross-tab revision starts a catalog refresh that stays in flight.
    const refresh = deferred<Reward[]>();
    vi.mocked(getRewards).mockReturnValueOnce(refresh.promise);
    externalDraft({ ...d, updatedAt: d.updatedAt + 100 });
    await waitFor(() => expect(getRewards).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: /Winter Blast/ }));
    // Refused: the URL is unchanged (#403).
    expect(screen.getByText('Choose an event to donate to')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/main$/);
    await act(async () => refresh.resolve([reward]));
    fireEvent.click(screen.getByRole('button', { name: /Winter Blast/ }));
    expect(await screen.findByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/donate/winter-blast');
  });

  it('offers the Event choice on a dead pinned URL with a Channel-less draft (#400)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
    ]);
    vi.mocked(getPublicEvent).mockImplementation((slug) =>
      slug === 'winter-blast'
        ? Promise.resolve(winterEvent)
        : Promise.reject(new Error('Not found')),
    );
    save(saved({ channelId: null, eventSlug: 'old-event', path: '/donate/old-event' }));
    renderAt('/donate/old-event');
    expect(
      await screen.findByText("That event isn't open for donations. Choose another stream."),
    ).toBeInTheDocument();
    expect(await screen.findByText('Choose an event to donate to')).toBeInTheDocument();
    expect(screen.queryByText('No channels are open right now.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Winter Blast/ }));
    expect(await screen.findByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/donate/winter-blast');
    // One Stream is preselected, so its picker is hidden (#576 decision 2).
    expect(screen.queryByRole('button', { name: 'Stream 1' })).not.toBeInTheDocument();
    expect(screen.queryByText(PICK_A_STREAM)).not.toBeInTheDocument();
    expect(screen.queryByText(/isn't open for donations/)).not.toBeInTheDocument();
    expect(sessionStorage.getItem('donation_event_v1')).toBe('e2');
  });

  it('keeps the donate flow working when session storage is blocked (#399, #400)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
    ]);
    const blocked = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    try {
      const first = renderAt('/donate?tab=rewards');
      fireEvent.click(await screen.findByRole('button', { name: /Winter Blast/ }));
      expect(await screen.findByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
      first.unmount();
      renderAt('/donate/marathon');
      expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
      expect(
        await screen.findByRole('button', { name: /^(Skip incentives|Review)/ }),
      ).toBeInTheDocument();
    } finally {
      blocked.mockRestore();
    }
  });

  it('carries the amount over with no notice when an empty draft switches Events (#403)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
    ]);
    save(saved({ amountCents: 1000, lastStep: 'donate', selections: [] }));
    renderAt('/donate');
    fireEvent.click(await screen.findByRole('button', { name: 'Change event' }));
    fireEvent.click(await screen.findByRole('button', { name: /Winter Blast/ }));
    expect(await screen.findByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
    expect(screen.queryByText(/were removed/)).not.toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Other amount ($)' })).toHaveValue(10);
    // The pinned URL preselects the new Event's only stream (#400), so its
    // picker is hidden (#576 decision 2).
    expect(screen.queryByRole('button', { name: 'Stream 1' })).not.toBeInTheDocument();
    expect(screen.queryByText(PICK_A_STREAM)).not.toBeInTheDocument();
  });

  it('treats re-picking the bound Event as no switch: the draft stays intact (#403)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    vi.mocked(getChannels).mockResolvedValue([
      channel,
      { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' },
    ]);
    vi.mocked(getRewards).mockResolvedValue([reward]);
    save(
      saved({
        amountCents: 1000,
        lastStep: 'donate',
        selections: [
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'r1',
            channel_id: null,
            label: 'Digital Reward',
            amount_cents: 500,
            insertion_order: 0,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
        ],
      }),
    );
    renderAt('/donate');
    expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
    expect(poolTab('Rewards')).toHaveAccessibleName(poolName('Rewards $5.00'));
    fireEvent.click(screen.getByRole('button', { name: 'Change event' }));
    fireEvent.click(await screen.findByRole('button', { name: /Marathon/ }));
    // The re-pick now navigates to the pinned URL (#400), so the heading
    // resolves with the slug lookup.
    expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
    expect(screen.queryByText(/were removed/)).not.toBeInTheDocument();
    expect(poolTab('Rewards')).toHaveAccessibleName(poolName('Rewards $5.00'));
    expect(screen.queryByText(PICK_A_STREAM)).not.toBeInTheDocument();
  });

  it('never touches a pending pledge when the donor switches Events (#403)', async () => {
    vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
    vi.mocked(reconcilePledge).mockResolvedValue(payment());
    save(
      saved({
        pendingToken: 'pending-one',
        displayName: 'Reader',
        selections: [
          {
            kind: 'REWARD',
            variant_id: null,
            target_id: 'r1',
            channel_id: null,
            label: 'Digital Reward',
            amount_cents: 500,
            insertion_order: 0,
            unit_price_cents: 500,
            reward_type: 'DIGITAL',
          },
        ],
      }),
    );
    renderAt('/donate');
    expect(await screen.findByRole('heading', { name: /Pending donation/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /change event/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/were removed/)).not.toBeInTheDocument();
    const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
    expect(draft.pendingToken).toBe('pending-one');
    expect(draft.selections).toHaveLength(1);
    expect(draft.displayName).toBe('Reader');
    expect(draft.amountCents).toBe(1000);
  });

  describe('review findings before release', () => {
    const side = { ...channel, id: 'c2', name: 'Side', slug: 'side' };
    const twoStreams: PublicEvent = { ...publicEvent, channels: [channel, side] };
    const target = {
      event_id: 'e1',
      id: 'g1',
      title: 'Glitch run',
      current_cents: 0,
      target_cents: 10000,
    };
    /** Two Streams on Marathon, one of them closable by a later catalog. */
    function twoStreamEvent() {
      vi.mocked(getChannels).mockResolvedValue([channel, side]);
      vi.mocked(getPublicEvents).mockResolvedValue([twoStreams]);
      vi.mocked(getPublicEvent).mockResolvedValue(twoStreams);
    }

    describe('deep links to a Stream', () => {
      const poll = (id: string, channel_id: string | null) => ({
        id,
        event_id: 'e1',
        channel_id,
        title: `Poll ${id}`,
        total_votes_cents: 0,
        is_active: true,
        options: [{ id: `${id}-o`, label: `Option ${id}`, votes_cents: 0 }],
      });
      /** A pick that only Stream 1 has, so a switch would drop it. */
      const mainOnly = {
        kind: 'TARGET' as const,
        target_id: 'g1',
        variant_id: null,
        channel_id: 'c1',
        label: 'Glitch run',
        amount_cents: 200,
        insertion_order: 0,
      };
      beforeEach(() => {
        twoStreamEvent();
        vi.mocked(getTargets).mockResolvedValue([{ ...target, channel_id: 'c1' }]);
      });
      /** Fails when "Choose a stream" shows at any moment, however short. */
      function watchForChoice() {
        let seen = false;
        const observer = new MutationObserver(() => {
          seen ||= screen.queryByRole('button', { name: 'Choose a stream' }) !== null;
        });
        observer.observe(document.body, { childList: true, subtree: true });
        return () => {
          observer.disconnect();
          return seen;
        };
      }
      const expectStream = async (index: 1 | 2) => {
        await waitFor(() => expect(mainButton()).toBeEnabled());
        expect(screen.getByRole('button', { name: `Stream ${index}` }).style.background).toBe(
          'var(--accent)',
        );
        await waitFor(() => expect(stored().channelId).toBe(`c${index}`));
      };

      it.each([
        ['main', 1, 'no draft', null],
        ['side', 2, 'no draft', null],
        ['side', 2, 'a draft on that Stream', { channelId: 'c2' }],
        ['side', 2, 'a draft on another Stream', { channelId: 'c1' }],
        ['side', 2, 'a draft on another Event', { channelId: 'c9', eventSlug: 'winter-blast' }],
      ] as const)(
        '/donate/marathon/%s selects Stream %i with %s',
        async (slug, n, _name, draft) => {
          if (draft?.channelId === 'c9')
            vi.mocked(getChannels).mockResolvedValue([
              channel,
              side,
              { ...channel, id: 'c9', slug: 'nine', event_id: 'e2' },
            ]);
          if (draft) save(saved({ ...draft, lastStep: 'donate' }));
          const choiceShown = watchForChoice();
          renderAt(`/donate/marathon/${slug}`);
          await expectStream(n);
          expect(choiceShown()).toBe(false);
          expect(screen.getByTestId('location')).toHaveTextContent(`/donate/marathon/${slug}`);
        },
      );

      it.each(['donate', 'review'] as const)(
        'asks before a link drops picks from a draft at %s, then switches',
        async (lastStep) => {
          save(saved({ lastStep, selections: [mainOnly] }));
          renderAt('/donate/marathon/side');
          expect(
            await screen.findByRole('heading', { name: 'Switch stream?' }),
          ).toBeInTheDocument();
          expect(stored().channelId).toBe('c1');
          fireEvent.click(screen.getByRole('button', { name: /Switch & clear/ }));
          await waitFor(() => expect(stored().channelId).toBe('c2'));
          expect(stored().selections).toEqual([]);
        },
      );

      it('pins a picked Stream in the URL, and that link opens it again', async () => {
        const { unmount } = renderAt('/donate/marathon');
        fireEvent.click(await screen.findByRole('button', { name: 'Stream 2' }));
        await waitFor(() =>
          expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/side$/),
        );
        unmount();
        localStorage.clear();
        renderAt('/donate/marathon/side');
        await expectStream(2);
      });

      it.each([
        ['no draft', null],
        ['a draft on another Stream', { channelId: 'c1' }],
      ] as const)(
        "an Event link to one Stream's poll opens that Stream and the poll with %s",
        async (_name, draft) => {
          vi.mocked(getPolls).mockResolvedValue([poll('p1', 'c1'), poll('p2', 'c2')]);
          if (draft) save(saved({ ...draft, lastStep: 'donate' }));
          const choiceShown = watchForChoice();
          renderAt('/donate/marathon?poll=p2');
          await expectStream(2);
          expect(screen.getByLabelText('Amount for Option p2')).toBeInTheDocument();
          expect(stored().tab).toBe('polls');
          expect(choiceShown()).toBe(false);
        },
      );

      it.each([
        ['/', 'donate'],
        ['/donate', 'donate'],
        ['/', 'review'],
      ] as const)('%s with a draft at %s takes the URL of its Stream', async (path, lastStep) => {
        save(saved({ channelId: 'c2', path: '/donate', eventSlug: null, lastStep }));
        renderAt(path);
        await waitFor(() =>
          expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/side$/),
        );
        expect(stored()).toMatchObject({ channelId: 'c2', lastStep });
        if (lastStep === 'review') {
          expect(await screen.findByRole('heading', { name: 'Review' })).toBeInTheDocument();
          fireEvent.click(screen.getByRole('button', { name: 'history back' }));
        }
        await expectStream(2);
      });

      it('adds the item of a pinned Stream link', async () => {
        vi.mocked(getTargets).mockResolvedValue([{ ...target, channel_id: 'c2' }]);
        renderAt('/donate/marathon/side?target=g1&amount=3');
        await expectStream(2);
        await waitFor(() =>
          expect(stored().selections[0]).toMatchObject({ target_id: 'g1', amount_cents: 300 }),
        );
      });

      it('still asks for a Stream when the linked incentive is on every Stream', async () => {
        vi.mocked(getPolls).mockResolvedValue([poll('p1', null)]);
        renderAt('/donate/marathon?poll=p1');
        expect(await screen.findByRole('button', { name: 'Choose a stream' })).toBeInTheDocument();
      });

      it('never selects a closed or unknown Stream', async () => {
        renderAt('/donate/marathon/gone');
        expect(
          await screen.findByText("That stream isn't open for donations."),
        ).toBeInTheDocument();
        expect(localStorage.getItem('donation_draft_v1')).toBeNull();
      });
    });

    it.each(['donate', 'review'] as const)(
      "never lets another Event's draft at %s pay from this Event's page",
      async (lastStep) => {
        const c3 = { ...channel, id: 'c3', slug: 'one', event_id: 'e2' };
        const c4 = { ...channel, id: 'c4', slug: 'two', event_id: 'e2' };
        const other: PublicEvent = { ...winterEvent, channels: [c3, c4] };
        vi.mocked(getChannels).mockResolvedValue([channel, c3, c4]);
        vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, other]);
        vi.mocked(getPublicEvent).mockResolvedValue(other);
        save(saved({ lastStep }));
        renderAt('/donate/winter-blast');
        expect(await screen.findByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: 'Choose a stream' })).toBeInTheDocument();
        expect(screen.queryByRole('group', { name: 'Incentive categories' })).toBeNull();
        expect(screen.queryByRole('button', { name: /^(Skip incentives|Review)/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /confirm & donate/i })).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Stream 2' }));
        expect(await screen.findByRole('button', { name: /^Skip incentives/ })).toBeInTheDocument();
        expect(stored().channelId).toBe('c4');
      },
    );

    it('keeps the Stream in use when Back reaches a step entry of the previous one', async () => {
      twoStreamEvent();
      renderAt('/donate/marathon');
      fireEvent.click(await screen.findByRole('button', { name: 'Stream 1' }));
      fireEvent.click(await screen.findByRole('button', { name: /^Skip incentives/ }));
      await reviewEntered();
      fireEvent.click(screen.getByRole('button', { name: /Edit amount or incentives/ }));
      fireEvent.click(await screen.findByRole('button', { name: 'Stream 2' }));
      await waitFor(() =>
        expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/side$/),
      );

      fireEvent.click(screen.getByRole('button', { name: 'history back' }));

      expect(await screen.findByRole('heading', { name: 'Review' })).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/side$/),
      );
      expect(screen.getByText(/You are donating to/)).toHaveTextContent('Stream 2');
      expect(stored().channelId).toBe('c2');
      expect(screen.queryByRole('heading', { name: 'Switch stream?' })).toBeNull();

      // One step further back is the first donate entry: still Stream 2.
      fireEvent.click(screen.getByRole('button', { name: 'history back' }));
      expect(await screen.findByRole('button', { name: 'Stream 2' })).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/side$/),
      );
      expect(stored().channelId).toBe('c2');
    });

    it('asks for a Stream when the one in use closes, instead of selecting it again', async () => {
      vi.useFakeTimers({
        toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      });
      try {
        twoStreamEvent();
        save(saved({ lastStep: 'donate' }));
        renderAt('/donate/marathon/main');
        await act(async () => {
          await vi.advanceTimersByTimeAsync(10);
        });
        expect(mainButton()).toBeInTheDocument();
        vi.mocked(getChannels).mockResolvedValue([side]);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(INCENTIVES_POLL_MS);
        });
        expect(screen.getByText(/Stream is no longer available/)).toBeInTheDocument();
        expect(stored().channelId).toBeNull();
        expect(screen.getByRole('button', { name: 'Choose a stream' })).toBeInTheDocument();
        // The one Stream left is a choice now: the donor did not ask for it.
        fireEvent.click(screen.getByRole('button', { name: 'Stream 1' }));
        await act(async () => {
          await vi.advanceTimersByTimeAsync(10);
        });
        expect(stored().channelId).toBe('c2');
      } finally {
        vi.useRealTimers();
      }
    });

    it('takes the next pick after the draft was deleted while the page stayed open', async () => {
      vi.mocked(getRewards).mockResolvedValue([reward]);
      save(saved({ lastStep: 'donate', amountCents: 2500 }));
      renderAt('/donate/marathon/main');
      await screen.findByRole('button', { name: 'Add' });
      externalDraft(null);
      await screen.findByRole('button', { name: /^Skip incentives/ });
      expect(localStorage.getItem('donation_draft_v1')).toBeNull();
      fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
      expect(stored()).toMatchObject({
        amountCents: 2500,
        channelId: 'c1',
        selections: [{ target_id: 'r1' }],
      });
    });

    it('opens the review from "Skip incentives" after the draft was deleted', async () => {
      save(saved({ lastStep: 'donate', amountCents: 2500 }));
      renderAt('/donate/marathon/main');
      await screen.findByRole('button', { name: /^Skip incentives/ });
      externalDraft(null);
      await waitFor(() => expect(mainButton()).toBeEnabled());
      fireEvent.click(mainButton());
      expect(await screen.findByRole('heading', { name: 'Review' })).toBeInTheDocument();
      expect(await findPayButton()).toHaveTextContent('Confirm & donate $25.00');
    });

    it('shows no amount buttons on the review, where they would not change the charge', async () => {
      save(saved({ amountCents: 2500 }));
      renderAt();
      await findPayButton();
      expect(screen.queryByRole('button', { name: '$50' })).toBeNull();
      expect(screen.queryByRole('spinbutton', { name: 'Other amount ($)' })).toBeNull();
    });

    /** The review's total, both pay buttons and the amount sent to checkout. */
    async function expectCharged(dollars: number) {
      const text = `$${dollars}.00`;
      const form = screen.getByRole('form', { name: 'Your donation' });
      await waitFor(() =>
        expect(within(form).getByText('Donation amount').nextElementSibling).toHaveTextContent(
          text,
        ),
      );
      const pay = screen.getAllByRole('button', { name: /confirm & donate/i });
      expect(pay).toHaveLength(2);
      for (const button of pay) expect(button).toHaveTextContent(`Confirm & donate ${text}`);
      await waitFor(() => expect(pay[0]).toBeEnabled());
      vi.mocked(createPledge).mockResolvedValue(payment());
      vi.mocked(reconcilePledge).mockResolvedValue(payment());
      fireEvent.click(pay[0]!);
      await waitFor(() => expect(createPledge).toHaveBeenCalledTimes(1));
      expect(vi.mocked(createPledge).mock.calls[0]![0]).toMatchObject({
        pledge_amount_cents: dollars * 100,
      });
    }

    it('charges the amount changed through "Edit amount or incentives"', async () => {
      localStorage.setItem('last_donor_email', 'donor@example.com');
      save(saved({ amountCents: 2500, comment: 'Go team' }));
      renderAt('/donate/marathon/main');
      await findPayButton();
      fireEvent.click(screen.getByRole('button', { name: /Edit amount or incentives/ }));
      fireEvent.click(await screen.findByRole('button', { name: '$50' }));
      fireEvent.click(await screen.findByRole('button', { name: /^Skip incentives/ }));
      await screen.findByRole('heading', { name: 'Review' });
      expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Go team');
      await expectCharged(50);
    });

    it('charges the raised amount after "Raise my donation" on the review', async () => {
      localStorage.setItem('last_donor_email', 'donor@example.com');
      vi.mocked(getRewards).mockResolvedValue([{ ...reward, cost_cents: 2500 }]);
      save(
        saved({
          amountCents: 1000,
          selections: [
            {
              kind: 'REWARD',
              target_id: 'r1',
              variant_id: null,
              amount_cents: 2500,
              label: 'Digital Reward',
              insertion_order: 0,
            },
          ],
        }),
      );
      renderAt('/donate/marathon/main');
      const raises = await screen.findAllByRole('button', {
        name: /raise my donation to \$25\.00/i,
      });
      fireEvent.click(raises[0]!);
      await waitFor(() => expect(screen.queryByRole('button', { name: /raise my/i })).toBeNull());
      await expectCharged(25);
    });

    it('opens the review at the top of the page', async () => {
      const scrollTo = vi.fn();
      vi.stubGlobal('scrollTo', scrollTo);
      save(saved({ lastStep: 'donate' }));
      renderAt('/donate/marathon/main');
      fireEvent.click(await screen.findByRole('button', { name: /^Skip incentives/ }));
      await screen.findByRole('heading', { name: 'Review' });
      await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 0));
    });

    it('scrolls to the message when a payment does not start', async () => {
      const scrolled: string[] = [];
      Element.prototype.scrollIntoView = function (this: Element) {
        scrolled.push(this.textContent ?? '');
      };
      try {
        save(saved());
        vi.mocked(createPledge).mockRejectedValue({
          response: { status: 400, data: { error: 'Blocked word' } },
        });
        renderAt();
        const pay = await findPayButton();
        await waitFor(() => expect(pay).toBeEnabled());
        fireEvent.click(pay);
        await waitFor(() => expect(scrolled).toEqual(['Blocked word']));
      } finally {
        delete (Element.prototype as Partial<Element>).scrollIntoView;
      }
    });

    it('opens the folded card a poll link names', async () => {
      vi.mocked(getPolls).mockResolvedValue(
        Array.from({ length: 6 }, (_, i) => ({
          event_id: 'e1',
          id: `p${i}`,
          title: `Poll ${i}`,
          total_votes_cents: 0,
          options: [{ id: `o${i}`, label: 'Runner', votes_cents: 0 }],
        })),
      );
      renderAt('/donate/marathon?poll=p4');
      expect(await screen.findByRole('button', { name: /^Poll 4/ })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      expect(screen.getByRole('button', { name: /^Poll 0/ })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      expect(screen.getByRole('button', { name: /^Poll 3/ })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
    });

    it('closes the last open card of a folded category', async () => {
      vi.mocked(getTargets).mockResolvedValue(
        Array.from({ length: 6 }, (_, i) => ({ ...target, id: `g${i}`, title: `Target ${i}` })),
      );
      renderAt();
      await choose('$5');
      const toggles = await screen.findAllByRole('button', { name: /^Target \d/ });
      fireEvent.click(toggles[0]!);
      for (const t of toggles) expect(t).toHaveAttribute('aria-expanded', 'false');
    });
  });

  describe('Change event on pinned URLs (#504)', () => {
    const sideChannel = { ...channel, id: 'c3', name: 'Side', slug: 'side', event_id: 'e2' };
    const sharedReward = {
      kind: 'REWARD' as const,
      variant_id: null,
      target_id: 'r1',
      channel_id: null,
      label: 'Digital Reward',
      amount_cents: 500,
      insertion_order: 0,
      unit_price_cents: 500,
      reward_type: 'DIGITAL' as const,
    };
    beforeEach(() => {
      vi.mocked(getPublicEvents).mockResolvedValue([publicEvent, winterEvent]);
      vi.mocked(getChannels).mockResolvedValue([channel, sideChannel]);
    });

    it.each(['/donate/marathon', '/donate/marathon/main', '/donate/winter-blast'])(
      'shows Change event on a shared or reloaded link %s',
      async (path) => {
        renderAt(path);
        expect(await screen.findByRole('button', { name: 'Change event' })).toBeEnabled();
      },
    );

    it('shows Change event after a pick on the choose-an-event screen', async () => {
      renderAt('/donate');
      fireEvent.click(await screen.findByRole('button', { name: /Winter Blast/ }));
      expect(await screen.findByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/winter-blast$/);
      expect(await screen.findByRole('button', { name: 'Change event' })).toBeEnabled();
    });

    it('shows Change event after a ?tab= redirect', async () => {
      sessionStorage.setItem('donation_event_v1', 'e1');
      renderAt('/donate?tab=rewards');
      await waitFor(() =>
        expect(screen.getByTestId('location')).toHaveTextContent('/donate/marathon?tab=rewards'),
      );
      expect(await screen.findByRole('button', { name: 'Change event' })).toBeEnabled();
    });

    it.each(['/donate', '/donate/marathon', '/donate/marathon/main'])(
      'hides Change event at %s with one active Event',
      async (path) => {
        vi.mocked(getPublicEvents).mockResolvedValue([publicEvent]);
        renderAt(path);
        expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
        await waitFor(() => expect(getPublicEvents).toHaveBeenCalled());
        await act(async () => {});
        expect(screen.queryByRole('button', { name: 'Change event' })).not.toBeInTheDocument();
      },
    );

    it('switches from a pinned URL: one notice, amount kept, new Event pinned', async () => {
      vi.mocked(getRewards).mockResolvedValue([reward]);
      save(saved({ amountCents: 1000, lastStep: 'donate', selections: [sharedReward] }));
      renderAt('/donate/marathon/main?tab=rewards');
      expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Change event' })).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Change event' }));
      fireEvent.click(await screen.findByRole('button', { name: /Winter Blast/ }));
      // With picks on board, changing Event warns first (#576 decision 7).
      fireEvent.click(await screen.findByRole('button', { name: /switch & clear those picks/i }));
      expect(await screen.findByRole('heading', { name: 'Winter Blast' })).toBeInTheDocument();
      expect(screen.getByTestId('location')).toHaveTextContent(
        /^\/donate\/winter-blast\?tab=rewards$/,
      );
      expect(screen.getAllByText('Selections from Marathon were removed.')).toHaveLength(1);
      expect(sessionStorage.getItem('donation_event_v1')).toBe('e2');
      await waitFor(() =>
        expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).channelId).toBe('c3'),
      );
      const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
      expect(draft.selections).toEqual([]);
      expect(draft.amountCents).toBe(1000);
    });

    it('keeps the draft and URL when the pinned Event is re-picked', async () => {
      vi.mocked(getRewards).mockResolvedValue([reward]);
      save(saved({ amountCents: 1000, lastStep: 'donate', selections: [sharedReward] }));
      renderAt('/donate/marathon/main?tab=rewards');
      expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Change event' })).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Change event' }));
      expect(screen.getByText('Choose an event to donate to')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Marathon/ }));
      expect(await screen.findByRole('heading', { name: 'Marathon' })).toBeInTheDocument();
      expect(screen.getByTestId('location')).toHaveTextContent(
        /^\/donate\/marathon\/main\?tab=rewards$/,
      );
      expect(screen.queryByText(/were removed/)).not.toBeInTheDocument();
      expect(poolTab('Rewards')).toHaveAccessibleName(poolName('Rewards $5.00'));
      const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
      expect(draft.selections).toHaveLength(1);
      expect(draft.channelId).toBe('c1');
    });
  });

  it('keeps typed target amounts and open cards through the review and back', async () => {
    vi.mocked(getTargets).mockResolvedValue(
      Array.from({ length: 6 }, (_, i) => ({
        event_id: 'e1',
        id: `g${i}`,
        title: `Target ${i}`,
        current_cents: 0,
        target_cents: 10000,
      })),
    );
    save(saved({ lastStep: 'donate' }));
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: /^Target 3/ }));
    fireEvent.change(screen.getByLabelText('Amount for Target 3'), { target: { value: '4.50' } });
    fireEvent.click(screen.getByRole('button', { name: /^(Skip incentives|Review)/ }));
    await screen.findByRole('heading', { name: 'Review' });
    fireEvent.click(screen.getByRole('button', { name: /Edit amount or incentives/ }));

    expect(await screen.findByRole('button', { name: /^Target 3/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByLabelText('Amount for Target 3')).toHaveValue(4.5);
  });

  it('gives a picked target the amount typed just before browser Back', async () => {
    vi.mocked(getTargets).mockResolvedValue([
      { event_id: 'e1', id: 'g1', title: 'Glitch run', current_cents: 0, target_cents: 10000 },
    ]);
    save(saved({ lastStep: 'donate', selections: [] }));
    renderAt();
    fireEvent.change(await screen.findByLabelText('Amount for Glitch run'), {
      target: { value: '2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: /^Review/ }));
    await reviewEntered();
    fireEvent.click(screen.getByRole('button', { name: 'history back' }));
    // Typed, and Forward follows before the debounce or a blur.
    const again = await screen.findByLabelText('Amount for Glitch run');
    again.focus();
    fireEvent.change(again, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'history forward' }));
    await screen.findByRole('heading', { name: 'Review' });
    await waitFor(() => expect(stored().selections[0]!.amount_cents).toBe(300));
  });

  it('keeps gold for the main button: Add and Confirm outlined, Remove purple', async () => {
    vi.mocked(getTargets).mockResolvedValue([
      { event_id: 'e1', id: 'g1', title: 'Glitch run', current_cents: 0, target_cents: 10000 },
    ]);
    save(saved({ lastStep: 'donate', selections: [] }));
    renderAt();
    fireEvent.change(await screen.findByLabelText('Amount for Glitch run'), {
      target: { value: '2' },
    });
    const add = screen.getByRole('button', { name: 'Add' });
    expect(add).toHaveClass('btrl-button-outline');
    fireEvent.click(add);
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveClass('btrl-button-purple');
    expect(screen.getByRole('button', { name: /^Review/ }).className).not.toMatch(/outline|purple/);
  });

  describe('folded cards', () => {
    const rewards = (first: Partial<Reward> = {}) =>
      Array.from({ length: 6 }, (_, i) => ({
        ...reward,
        id: `r${i + 1}`,
        title: `Reward ${i + 1}`,
        image_url: `/r${i + 1}.png`,
        ...(i === 1 ? first : {}),
      }));
    const toggleOf = (name: RegExp) => screen.findByRole('button', { name });

    it.each(['reward', 'poll', 'target'])(
      'keeps the chevron of a %s in the card corner, open and closed',
      async (category) => {
        vi.mocked(getRewards).mockResolvedValue(rewards());
        vi.mocked(getPolls).mockResolvedValue(
          Array.from({ length: 6 }, (_, i) => ({
            event_id: 'e1',
            id: `p${i + 1}`,
            title: `Poll ${i + 1}`,
            total_votes_cents: 0,
            is_active: true,
            options: [{ id: `o${i + 1}`, label: 'One', votes_cents: 0 }],
          })),
        );
        vi.mocked(getTargets).mockResolvedValue(
          Array.from({ length: 6 }, (_, i) => ({
            event_id: 'e1',
            id: `g${i + 1}`,
            title: `Target ${i + 1}`,
            current_cents: 0,
            target_cents: 10000,
          })),
        );
        save(saved({ lastStep: 'donate' }));
        renderAt();
        const toggle = await toggleOf(new RegExp(`^${category} 2`, 'i'));
        const chevron = within(toggle).getByTestId('fold-chevron');
        const card = toggle.closest<HTMLElement>('.btrl-panel')!;
        const place = () => [chevron.className, chevron.offsetParent, toggle.contains(chevron)];
        // Placed from the card's own corner, not from the title row, which the
        // price and the share link make narrower.
        expect(card).toHaveClass('relative');
        expect(chevron).toHaveClass('absolute', 'w-11', 'h-11');
        // A hover lift on the button would become the box it is placed in.
        expect(toggle).toHaveClass('hover:!transform-none');
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(chevron.querySelector('svg')).not.toHaveClass('rotate-180');
        const closed = place();

        toggle.focus();
        fireEvent.click(toggle);

        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(chevron.querySelector('svg')).toHaveClass('rotate-180');
        expect(card).toHaveClass('relative');
        expect(place()).toEqual(closed);
        // The control is the same element, first in the card, and keeps the focus.
        expect(toggle).toHaveFocus();
        expect(within(card).getAllByRole('button')[0]).toBe(toggle);
      },
    );

    it('shows a closed reward its picture beside the title, and an open one the large picture under it', async () => {
      vi.mocked(getRewards).mockResolvedValue(rewards());
      save(saved({ lastStep: 'donate' }));
      renderAt();
      const toggle = await toggleOf(/^Reward 2/);
      const thumbnail = toggle.querySelector('img')!;
      expect(thumbnail).toHaveAttribute('src', '/r2.png');
      expect(thumbnail).toHaveAttribute('alt', '');
      expect(thumbnail).toHaveAttribute('loading', 'lazy');
      expect(thumbnail).toHaveClass('w-10', 'h-10', 'object-cover');

      fireEvent.click(toggle);

      expect(toggle.querySelector('img')).toBeNull();
      const large = screen.getByRole('img', { name: 'Reward 2' });
      expect(large).toHaveClass('h-40');
      // Under the title: opening the card leaves its title in place.
      expect(toggle.compareDocumentPosition(large) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('shows a neutral placeholder for a closed reward without a picture, and none when open', async () => {
      vi.mocked(getRewards).mockResolvedValue(rewards({ image_url: null }));
      save(saved({ lastStep: 'donate' }));
      renderAt();
      const toggle = await toggleOf(/^Reward 2/);
      expect(toggle.querySelector('img')).toBeNull();
      const placeholder = within(toggle).getByTestId('reward-placeholder');
      expect(placeholder).toHaveAttribute('aria-hidden', 'true');
      expect(placeholder).toHaveClass('w-10', 'h-10');
      fireEvent.click(toggle);
      expect(within(toggle).queryByTestId('reward-placeholder')).toBeNull();
    });

    it('swaps a picture that fails to load for the placeholder', async () => {
      vi.mocked(getRewards).mockResolvedValue(rewards());
      save(saved({ lastStep: 'donate' }));
      renderAt();
      const toggle = await toggleOf(/^Reward 2/);
      fireEvent.error(toggle.querySelector('img')!);
      expect(toggle.querySelector('img')).toBeNull();
      expect(within(toggle).getByTestId('reward-placeholder')).toHaveClass('w-10', 'h-10');
    });
  });

  describe('Stream picker on desktop', () => {
    const twoChannels = [channel, { ...channel, id: 'c2', name: 'Side', slug: 'side' }];
    beforeEach(() => {
      viewport(true);
      vi.mocked(getChannels).mockResolvedValue(twoChannels);
      vi.mocked(getPublicEvents).mockResolvedValue([{ ...publicEvent, channels: twoChannels }]);
      vi.mocked(getPublicEvent).mockResolvedValue({ ...publicEvent, channels: twoChannels });
    });

    it.each(['/', '/donate/marathon'])(
      'sits mid-page until a pick on %s, then in the header with the focus on the pick',
      async (path) => {
        renderAt(path);
        await screen.findByRole('heading', { name: 'Choose a stream' });
        const header = () =>
          screen.getByRole('group', { name: 'Donation amount' }).closest('header')!;
        // One picker, and outside the header row.
        const picker = screen.getByRole('group', { name: 'Stream' });
        expect(header()).not.toContainElement(picker);
        expect(
          screen.getByText('Pick a stream to see its polls, targets and rewards.'),
        ).toBeInTheDocument();
        const main = screen.getByRole('button', { name: 'Choose a stream' });
        fireEvent.click(main);
        expect(within(picker).getByRole('button', { name: 'Stream 1' })).toHaveFocus();

        const second = within(picker).getByRole('button', { name: 'Stream 2' });
        second.focus();
        fireEvent.click(second);

        await waitFor(() =>
          expect(screen.getByTestId('location')).toHaveTextContent(/^\/donate\/marathon\/side$/),
        );
        await waitFor(() =>
          expect(screen.getByRole('button', { name: 'Stream 2', pressed: true })).toHaveFocus(),
        );
        expect(header()).toContainElement(screen.getByRole('group', { name: 'Stream' }));
      },
    );

    it('stays in the header below 1024px', async () => {
      viewport(false);
      renderAt('/donate/marathon');
      await screen.findByRole('heading', { name: 'Choose a stream' });
      const picker = screen.getByRole('group', { name: 'Stream' });
      expect(picker.closest('header')).not.toBeNull();
      expect(
        screen.getByText('Pick a stream above to see its polls, targets and rewards.'),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Choose a stream' }));
      expect(within(picker).getByRole('button', { name: 'Stream 1' })).toHaveFocus();
    });

    it('stays in the header on a link that names the Stream', async () => {
      renderAt('/donate/marathon/side');
      const pick = await screen.findByRole('button', { name: 'Stream 2', pressed: true });
      expect(pick.closest('header')).not.toBeNull();
      expect(screen.queryByRole('heading', { name: 'Choose a stream' })).toBeNull();
    });
  });

  it('orders columns, tabs and bottom bar Rewards, Polls, Targets, and opens on Rewards', async () => {
    renderAt('/donate/marathon/main');
    const tabs = await screen.findByRole('group', { name: 'Incentive categories' });
    const words = ['Rewards', 'Polls', 'Targets'];
    const order = (texts: string[]) => texts.map((text) => words.find((w) => text.startsWith(w)));
    expect(
      order(
        within(tabs)
          .getAllByRole('button')
          .map((b) => b.textContent),
      ),
    ).toEqual(words);
    const columns = screen
      .getAllByRole('region')
      .map((el) => el.getAttribute('aria-label')!)
      .filter((label) => words.includes(label));
    expect(columns).toEqual(words);
    const bar = screen.getByTestId('donate-bottom-bar');
    expect(
      order(
        within(bar)
          .getAllByText(/^(Rewards|Polls|Targets):$/)
          .map((el) => el.textContent!),
      ),
    ).toEqual(words);

    await waitFor(() => expect(stored().tab).toBe('rewards'));
    expect(within(tabs).getByRole('button', { pressed: true })).toHaveTextContent('Rewards');
  });

  it.each([
    ['/donate/marathon/main', { tab: 'targets' }, 'Targets'],
    ['/donate/marathon/main?poll=p1', null, 'Polls'],
    ['/donate/marathon/main?target=g1', null, 'Targets'],
    ['/donate/marathon/main?reward=r1', { tab: 'polls' }, 'Rewards'],
  ] as const)('%s with draft %j opens the %s tab', async (path, draft, word) => {
    if (draft) save(saved({ ...draft, lastStep: 'donate' }));
    renderAt(path);
    const tabs = await screen.findByRole('group', { name: 'Incentive categories' });
    await waitFor(() =>
      expect(within(tabs).getByRole('button', { pressed: true })).toHaveTextContent(word),
    );
  });

  it('lists the review Rewards, Polls, Targets', async () => {
    save(
      saved({
        selections: (
          [
            ['TARGET', 'g1'],
            ['POLL_VOTE', 'o1'],
            ['REWARD', 'r1'],
          ] as const
        ).map(([kind, target_id], insertion_order) => ({
          kind,
          target_id,
          ...(kind === 'POLL_VOTE' ? { poll_id: 'p1' } : {}),
          variant_id: null,
          amount_cents: 500,
          label: kind,
          insertion_order,
        })),
      }),
    );
    vi.mocked(getTargets).mockResolvedValue([
      { event_id: 'e1', id: 'g1', title: 'Glitch run', current_cents: 0, target_cents: 10000 },
    ]);
    vi.mocked(getRewards).mockResolvedValue([reward]);
    vi.mocked(getPolls).mockResolvedValue([
      {
        event_id: 'e1',
        id: 'p1',
        title: 'Poll',
        total_votes_cents: 0,
        is_active: true,
        options: [{ id: 'o1', label: 'One', votes_cents: 0 }],
      },
    ]);
    renderAt('/donate/marathon/main');
    await screen.findByRole('region', { name: 'Rewards review' });
    expect(
      screen
        .getAllByRole('region', { name: / review$/ })
        .map((el) => el.getAttribute('aria-label')),
    ).toEqual(['Rewards review', 'Polls review', 'Targets review']);
  });
});
