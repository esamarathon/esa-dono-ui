import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Navbar from '../../src/components/Navbar';
import { DraftPledgeProvider as CartProvider } from '../../src/context/DraftPledgeContext';
import { FeatureFlagsProvider } from '../../src/context/FeatureFlagsContext';
import { ThemeProvider } from '../../src/context/ThemeContext';
import type { DonorWallet } from '../../src/types';

vi.mock('../../src/api/donor', () => ({ getDonor: vi.fn(), getSession: vi.fn() }));
vi.mock('../../src/api/rewards', () => ({ getRewards: vi.fn() }));
vi.mock('../../src/api/polls', () => ({ getPolls: vi.fn() }));
vi.mock('../../src/api/targets', () => ({ getTargets: vi.fn() }));
vi.mock('../../src/api/channels', () => ({ getChannels: vi.fn() }));
vi.mock('../../src/api/pledge', () => ({ createPledge: vi.fn(), getPledge: vi.fn() }));
vi.mock('../../src/api/featureFlags', () => ({ getFeatureFlags: vi.fn() }));
vi.mock('../../src/api/events', () => ({ getPublicEvent: vi.fn(), getPublicEvents: vi.fn() }));
vi.mock('../../src/lib/tracing', () => ({
  track: vi.fn(),
  trackAsync: vi.fn((_n: string, fn: () => unknown) => fn()),
  identifyDonor: vi.fn(),
}));
vi.mock('../../src/utils/authToken', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/authToken')>()),
  endSession: vi.fn().mockResolvedValue(undefined),
}));

import { getSession } from '../../src/api/donor';
import { getRewards } from '../../src/api/rewards';
import { getPolls } from '../../src/api/polls';
import { getTargets } from '../../src/api/targets';
import { getChannels } from '../../src/api/channels';
import { getFeatureFlags } from '../../src/api/featureFlags';
import { getPublicEvents } from '../../src/api/events';

function renderNavbar(initialEntry = '/') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <FeatureFlagsProvider>
        <CartProvider>
          <Navbar />
        </CartProvider>
      </FeatureFlagsProvider>
    </MemoryRouter>,
  );
}

/** The single account menu (#344) hides the theme controls and login. */
function openAccountMenu() {
  fireEvent.click(screen.getByRole('button', { name: 'account menu' }));
}

function donor(overrides: Partial<DonorWallet> = {}): DonorWallet {
  return {
    id: '1',
    email: 'donor@example.com',
    balance_remaining: 500,
    total_donated: 1000,
    role: 'USER',
    donations: [],
    reward_claims: [],
    poll_votes: [],
    fund_contributions: [],
    custom_entries: [],
    ...overrides,
  };
}

/** A saved draft pledge in the shell's draft store (#467): $25.00 on the
 *  marathon Main Channel. The legacy step spelling (#576 decision 11) reads as
 *  the donate step. */
function seedDraft() {
  localStorage.setItem(
    'donation_draft_v1',
    JSON.stringify({
      id: 'nav-draft',
      updatedAt: Date.now(),
      amountCents: 2500,
      selections: [],
      channelId: 'c1',
      eventSlug: 'marathon',
      path: '/donate/marathon/main',
      comment: '',
      displayName: '',
      lastStep: 'browse',
      tab: 'polls',
      pendingToken: null,
    }),
  );
}

describe('Navbar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    vi.mocked(getRewards).mockResolvedValue([]);
    vi.mocked(getPolls).mockResolvedValue([]);
    vi.mocked(getTargets).mockResolvedValue([]);
    vi.mocked(getChannels).mockResolvedValue([]);
    vi.mocked(getFeatureFlags).mockResolvedValue({
      auctions: false,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: false,
      'seasonal-themes': false,
    });
    vi.mocked(getPublicEvents).mockResolvedValue([]);
  });

  it('shows the dark-background ESA emblem linked to the homepage', async () => {
    renderNavbar();

    const homeLink = await screen.findByRole('link', { name: 'ESA home' });
    expect(homeLink).toHaveAttribute('href', '/');
    expect(homeLink).toContainElement(screen.getByRole('img', { name: 'ESA' }));
    expect(screen.getByRole('img', { name: 'ESA' })).toHaveAttribute(
      'src',
      '/brand/emblem-dark.svg',
    );
    expect(screen.queryByText('esa dono')).not.toBeInTheDocument();
  });

  it('shows the total raised only when the shell passes the slot (#581)', async () => {
    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <CartProvider>
            <Navbar total={<span data-testid="nav-total-slot">total</span>} />
          </CartProvider>
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('nav-total-slot')).toBeVisible();
    // jsdom does no layout: pin what index.css reads for --nav-bottom, and the
    // height of the links row that scrolls away on phones.
    expect(screen.getByRole('navigation')).toHaveClass('donor-nav', 'top-[-56px]', 'lg:top-0');
    // Staff shells render the plain Navbar: no slot, no total on staff pages.
    renderNavbar();
    expect(screen.getAllByTestId('nav-total-slot')).toHaveLength(1);
  });

  it('shows the light-background ESA emblem in light mode, still linked home (#198)', async () => {
    localStorage.setItem('dono_theme_mode', 'light');
    // A standard-opt-out donor sees the base emblem, never a season kit (#402).
    localStorage.setItem('dono_theme_variant', 'default');
    render(
      <MemoryRouter>
        <ThemeProvider>
          <FeatureFlagsProvider>
            <CartProvider>
              <Navbar />
            </CartProvider>
          </FeatureFlagsProvider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    const homeLink = await screen.findByRole('link', { name: 'ESA home' });
    expect(homeLink).toHaveAttribute('href', '/');
    expect(screen.getByRole('img', { name: 'ESA' })).toHaveAttribute(
      'src',
      '/brand/emblem-light.svg',
    );
  });

  it('shows the season kit emblem while a seasonal theme is live (#324)', async () => {
    // January puts the calendar on the winter theme; the seasonal variant
    // follows the calendar while the seasonal-themes flag is on (#402).
    vi.mocked(getFeatureFlags).mockResolvedValue({
      auctions: false,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: false,
      'seasonal-themes': true,
    });
    const month = vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(0);
    // Pin dark mode: with the system default, jsdom resolves
    // prefers-color-scheme: light and the emblem would use its light variant.
    localStorage.setItem('dono_theme_mode', 'dark');
    localStorage.setItem('dono_theme_variant', 'seasonal');

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <ThemeProvider>
            <CartProvider>
              <Navbar />
            </CartProvider>
          </ThemeProvider>
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('img', { name: 'ESA' })).toHaveAttribute(
      'src',
      '/brand/cube-winter-dark.svg',
    );
    month.mockRestore();
  });

  it('drops the home nav item while the logo keeps the homepage link (#576)', async () => {
    renderNavbar();
    expect(await screen.findByRole('link', { name: 'ESA home' })).toHaveAttribute('href', '/');
    // Accessible names match whole strings, so this catches only the text nav
    // item, never the logo's "ESA home".
    expect(screen.queryByRole('link', { name: 'home' })).not.toBeInTheDocument();
  });

  it('hides the login entry under the account menu when no donor token is present', async () => {
    renderNavbar();
    // nothing theme- or login-related sits inline in the navbar (#344)
    expect(screen.queryByText('login')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'color mode' })).toBeNull();

    openAccountMenu();
    const login = await screen.findByRole('link', { name: 'login' });
    expect(login).toHaveAttribute('href', '/wallet');
    expect(screen.queryByText('Logged in as')).toBeNull();
  });

  it('labels the primary donation link donate when no draft exists', async () => {
    renderNavbar();
    expect(await screen.findByRole('link', { name: 'donate' })).toHaveAttribute('href', '/donate');
    expect(screen.queryByRole('link', { name: 'contribute' })).not.toBeInTheDocument();
  });

  it('combines wallet/logout into a user dropdown for a plain USER donor, hiding moderate/admin', async () => {
    localStorage.setItem('donor_session_active', '1');
    vi.mocked(getSession).mockResolvedValue({
      authenticated: true,
      donor: donor({ role: 'USER' }),
    });

    renderNavbar();
    await waitFor(() => expect(getSession).toHaveBeenCalled());
    expect(screen.queryByText('Wallet')).toBeNull(); // collapsed until opened

    openAccountMenu();

    expect(await screen.findByText('Wallet')).toBeDefined();
    expect(screen.getByText('Logout')).toBeDefined();
    expect(screen.getByText('Logged in as')).toBeDefined();
    expect(screen.queryByText('login')).toBeNull();
    expect(screen.queryByText('Moderate')).toBeNull();
    expect(screen.queryByText('Admin')).toBeNull();
  });

  it('shows moderate but not admin for a MODERATOR donor', async () => {
    localStorage.setItem('donor_session_active', '1');
    vi.mocked(getSession).mockResolvedValue({
      authenticated: true,
      donor: donor({ role: 'MODERATOR' }),
    });

    renderNavbar();

    await waitFor(() => expect(getSession).toHaveBeenCalled());
    openAccountMenu();

    expect(await screen.findByText('Moderate')).toBeDefined();
    expect(screen.queryByText('Admin')).toBeNull();
  });

  it('shows both moderate and admin for an ADMIN donor', async () => {
    localStorage.setItem('donor_session_active', '1');
    vi.mocked(getSession).mockResolvedValue({
      authenticated: true,
      donor: donor({ role: 'ADMIN' }),
    });

    renderNavbar();

    await waitFor(() => expect(getSession).toHaveBeenCalled());
    openAccountMenu();

    expect(await screen.findByText('Moderate')).toBeDefined();
    expect(await screen.findByText('Admin')).toBeDefined();
  });

  it('falls back to the logged-out nav when the session probe reports no session', async () => {
    // Stale local session marker: the probe answers 200 {authenticated:false}
    // (issue #135) and the navbar must show the logged-out state without
    // surfacing any error.
    localStorage.setItem('donor_session_active', '1');
    vi.mocked(getSession).mockResolvedValue({ authenticated: false });

    renderNavbar();
    await waitFor(() => expect(getSession).toHaveBeenCalled());

    openAccountMenu();
    expect(await screen.findByRole('link', { name: 'login' })).toBeDefined();
    expect(screen.queryByText('Logged in as')).toBeNull();
  });

  it('labels the donation link donate with no draft outside the flow too (#576)', async () => {
    renderNavbar('/help');
    expect(await screen.findByRole('link', { name: 'donate' })).toHaveAttribute('href', '/donate');
  });

  it('offers resume to the saved Channel and step outside the flow, with no cart button (#576)', async () => {
    seedDraft();
    vi.mocked(getChannels).mockResolvedValue([
      { id: 'c1', name: 'Main', slug: 'main', event_id: 'e1', is_active: true },
    ]);
    renderNavbar('/help');
    expect(await screen.findByRole('link', { name: 'resume $25.00 donation' })).toHaveAttribute(
      'href',
      '/donate/marathon/main?step=donate&tab=polls&channel=c1',
    );
    expect(screen.queryByRole('button', { name: /cart/i })).not.toBeInTheDocument();
    // Phones hear the whole label but show a short one, so the links stay on the
    // one row the sticky navbar scrolls away (#581).
    expect(screen.getByText('donation')).toHaveClass('max-sm:sr-only');
  });

  it('does not offer to resume the untouched draft the donate page saves on opening', async () => {
    seedDraft();
    const draft = JSON.parse(localStorage.getItem('donation_draft_v1')!);
    localStorage.setItem('donation_draft_v1', JSON.stringify({ ...draft, amountCents: 1000 }));
    renderNavbar('/help');
    expect(await screen.findByRole('link', { name: 'donate' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^resume/ })).not.toBeInTheDocument();
  });

  it('reads donate at / with a draft, since / counts as inside the flow (#576)', async () => {
    seedDraft();
    vi.mocked(getChannels).mockResolvedValue([
      { id: 'c1', name: 'Main', slug: 'main', event_id: 'e1', is_active: true },
    ]);
    renderNavbar('/');
    // The label is plain here, but the link still returns to the draft.
    expect(await screen.findByRole('link', { name: 'donate' })).toHaveAttribute(
      'href',
      '/donate/marathon/main?step=donate&tab=polls&channel=c1',
    );
    expect(screen.queryByRole('link', { name: 'resume $25.00 donation' })).not.toBeInTheDocument();
  });

  it('hides the auctions nav link when the auctions feature flag is disabled', async () => {
    renderNavbar();
    await waitFor(() => expect(getFeatureFlags).toHaveBeenCalled());
    expect(screen.queryByText('auctions')).toBeNull();
  });

  it('shows the auctions nav link when the auctions feature flag is enabled', async () => {
    vi.mocked(getFeatureFlags).mockResolvedValue({
      auctions: true,
      'auto-approve-custom-entries': false,
      'auto-poll-pick': false,
      'auto-poll-pick-with-comment': false,
      'auto-target-pick-with-comment': false,
      feedback: false,
      'seasonal-themes': false,
    });
    renderNavbar();
    expect(await screen.findByText('auctions')).toBeDefined();
  });

  it('keeps the top bar inside a 320px viewport (#574)', async () => {
    renderNavbar();
    // jsdom does not lay out: pin the responsive spacing that keeps the row
    // (mark, links, donate, account) inside 320px — the real fit is measured
    // in a browser at 320px, 375px and 1920px.
    const nav = screen.getByRole('navigation');
    expect(nav).toHaveClass('max-sm:gap-3', 'max-sm:px-4');
  });
});
