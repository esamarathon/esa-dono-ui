import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  getDonor: vi.fn(),
  getSession: vi.fn(),
  requestToken: vi.fn(),
  getOAuthProviders: vi.fn(),
  getFeatureFlags: vi.fn(),
  track: vi.fn(),
  identifyDonor: vi.fn(),
  startSession: vi.fn(),
  openSignInLink: vi.fn(),
  getSignInLinkEmail: vi.fn(),
  confirmSignInLink: vi.fn(),
  endSession: vi.fn(),
  noteSessionEstablished: vi.fn(),
  clearSessionMarker: vi.fn(),
}));

vi.mock('../../src/api/donor', () => ({
  getDonor: mocks.getDonor,
  getSession: mocks.getSession,
  requestToken: mocks.requestToken,
  getPoolCredits: vi.fn().mockResolvedValue({ wallet_credit_cents: 0, events: [] }),
  getPoolCreditEvent: vi.fn(),
  applyPoolCredits: vi.fn(),
}));
vi.mock('../../src/api/auth', () => ({ getOAuthProviders: mocks.getOAuthProviders }));
vi.mock('../../src/api/featureFlags', () => ({ getFeatureFlags: mocks.getFeatureFlags }));
vi.mock('../../src/lib/tracing', () => ({
  track: mocks.track,
  identifyDonor: mocks.identifyDonor,
}));
vi.mock('../../src/utils/authToken', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/authToken')>()),
  extractToken: (v: string) => (v || '').trim(),
  startSession: mocks.startSession,
  openSignInLink: mocks.openSignInLink,
  getSignInLinkEmail: mocks.getSignInLinkEmail,
  confirmSignInLink: mocks.confirmSignInLink,
  endSession: mocks.endSession,
  noteSessionEstablished: mocks.noteSessionEstablished,
  clearSessionMarker: mocks.clearSessionMarker,
}));

import MyWallet from '../../src/pages/MyWallet';
import { FeatureFlagsProvider } from '../../src/context/FeatureFlagsContext';

const wallet = {
  id: 'd1',
  email: 'alice@example.com',
  balance_remaining: 1000,
  total_donated: 5000,
  role: 'USER',
  donations: [],
  reward_claims: [],
  poll_votes: [],
  fund_contributions: [],
  custom_entries: [],
};

describe('MyWallet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOAuthProviders.mockResolvedValue({ providers: [] });
    mocks.getFeatureFlags.mockResolvedValue({ auctions: false });
    // Signed-in by default; individual tests override for the logged-out path.
    mocks.getSession.mockResolvedValue({
      authenticated: true,
      donor: { id: 'd1', email: 'alice@example.com', role: 'USER', balance_remaining: 1000 },
    });
  });

  it('shows the login form without an error when the session probe reports no session', async () => {
    mocks.getSession.mockResolvedValue({ authenticated: false });

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Access your wallet')).toBeInTheDocument();
    // "No session" is the expected logged-out answer, not an error (#135).
    expect(screen.queryByText(/No active wallet session/)).not.toBeInTheDocument();
    expect(mocks.getDonor).not.toHaveBeenCalled();
    expect(mocks.clearSessionMarker).toHaveBeenCalled();
  });

  it('shows the wallet when a donor is logged in', async () => {
    mocks.getDonor.mockResolvedValue(wallet);

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('My wallet')).toBeInTheDocument();
    expect(screen.getByText('alice@example.com')).toBeInTheDocument();
    expect(screen.getByText('No donations yet.')).toBeInTheDocument();
  });

  it.each([
    { state: 'disabled', flags: { auctions: false } },
    { state: 'missing', flags: {} },
    { state: 'unavailable', flags: new Error('flags unavailable') },
  ])('hides auction empty states when the flag is $state', async ({ flags }) => {
    if (flags instanceof Error) {
      mocks.getFeatureFlags.mockRejectedValue(flags);
    } else {
      mocks.getFeatureFlags.mockResolvedValue(flags);
    }
    mocks.getDonor.mockResolvedValue(wallet);

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('My wallet')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'My bids' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'My auction wins' })).not.toBeInTheDocument();
    expect(screen.queryByText('No auction bids yet.')).not.toBeInTheDocument();
    expect(screen.queryByText('No auction wins yet.')).not.toBeInTheDocument();
  });

  it('shows auction empty states when auctions are enabled', async () => {
    mocks.getFeatureFlags.mockResolvedValue({ auctions: true });
    mocks.getDonor.mockResolvedValue(wallet);

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('No auction bids yet.')).toBeInTheDocument();
    expect(screen.getByText('No auction wins yet.')).toBeInTheDocument();
  });

  it.each([false, true])('gates existing auction details with auctions=%s', async (enabled) => {
    mocks.getFeatureFlags.mockResolvedValue({ auctions: enabled });
    mocks.getDonor.mockResolvedValue({
      ...wallet,
      bids: [
        {
          id: 'bid1',
          amount_cents: 1000,
          status: 'ACTIVE',
          created_at: '2026-01-01T00:00:00Z',
          auction: { title: 'Signed guitar bid', status: 'OPEN' },
        },
      ],
      auction_offers: [
        {
          id: 'offer1',
          amount_cents: 2000,
          checkout_url: 'https://checkout.example.com/offer1',
          expires_at: '2026-01-02T00:00:00Z',
          auction: { title: 'Signed poster offer' },
        },
      ],
      auction_wins: [
        {
          id: 'win1',
          winning_bid_cents: 3000,
          status: 'FULFILLED',
          created_at: '2026-01-01T00:00:00Z',
          auction: { title: 'Signed game win' },
        },
      ],
    });

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('My wallet')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'My bids' }) !== null).toBe(enabled);
    expect(screen.queryByRole('heading', { name: 'My auction wins' }) !== null).toBe(enabled);
    expect(screen.queryByRole('heading', { name: 'Pay for your win' }) !== null).toBe(enabled);
    expect(screen.queryByText('Signed guitar bid') !== null).toBe(enabled);
    expect(screen.queryByText('Signed poster offer') !== null).toBe(enabled);
    expect(screen.queryByText('Signed game win') !== null).toBe(enabled);
    expect(screen.queryByRole('link', { name: 'Pay now' }) !== null).toBe(enabled);
    expect(screen.getByRole('heading', { name: 'Donation history' })).toBeInTheDocument();
  });

  it("shows each donation's channel in the donation history (#53)", async () => {
    mocks.getDonor.mockResolvedValue({
      ...wallet,
      donations: [
        {
          id: 'don1',
          amount_cents: 1000,
          comment: null,
          created_at: '2026-01-01T00:00:00Z',
          channel: { id: 'c1', name: 'Stream 1' },
        },
        {
          id: 'don2',
          amount_cents: 500,
          comment: null,
          created_at: '2026-01-02T00:00:00Z',
          channel: null,
        },
      ],
    });

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Stream 1')).toBeInTheDocument();
    expect(screen.getByText('shared')).toBeInTheDocument();
  });

  it('submits a token and starts a session', async () => {
    mocks.getDonor.mockRejectedValue(new Error('no session'));
    mocks.startSession.mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    fireEvent.change(await screen.findByPlaceholderText('https://.../wallet?token=...'), {
      target: { value: 'tok123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open wallet' }));

    await waitFor(() => expect(mocks.startSession).toHaveBeenCalledWith('tok123'));
  });

  it('rejects an empty token', async () => {
    mocks.getDonor.mockRejectedValue(new Error('no session'));

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Open wallet' }));

    expect(
      await screen.findByText(/Paste the full link from your donation email/),
    ).toBeInTheDocument();
  });

  it('requests a new magic link by email', async () => {
    mocks.getDonor.mockRejectedValue(new Error('no session'));
    mocks.requestToken.mockResolvedValue({ success: true });

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    fireEvent.change(await screen.findByPlaceholderText('you@example.com'), {
      target: { value: 'alice@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a link' }));

    expect(await screen.findByText(/fresh link is on its way/)).toBeInTheDocument();
  });

  it('shows the sections in decision-15 order, with sign-in in between (#575)', async () => {
    mocks.getSession.mockResolvedValue({ authenticated: false });
    mocks.getOAuthProviders.mockResolvedValue({ providers: ['discord'] });

    const { container } = render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(/Enter your email and we'll send you a link/),
    ).toBeInTheDocument();
    const text = container.textContent ?? '';
    const emailAt = text.indexOf('Enter your email');
    const signInAt = text.indexOf('Sign in with discord');
    const linkAt = text.indexOf('Have a link already?');
    expect(emailAt).toBeGreaterThan(-1);
    expect(signInAt).toBeGreaterThan(emailAt);
    expect(linkAt).toBeGreaterThan(signInAt);
    expect(screen.getByRole('button', { name: 'Email me a link' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open wallet' })).toBeInTheDocument();
  });

  it('shows a failed-link error first, above the email section (#575 decision 15)', async () => {
    mocks.getSession.mockResolvedValue({ authenticated: false });
    mocks.startSession.mockRejectedValue(new Error('expired'));

    const { container } = render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    fireEvent.change(await screen.findByPlaceholderText('https://.../wallet?token=...'), {
      target: { value: 'expired-link' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open wallet' }));

    expect(
      await screen.findByText(
        'Invalid or expired link. Paste the newest link from your donation email.',
      ),
    ).toBeInTheDocument();
    const text = container.textContent ?? '';
    expect(text.indexOf('Invalid or expired link.')).toBeLessThan(text.indexOf('Enter your email'));
  });

  it.each([
    ['discord', /Your Discord email isn't verified, so we emailed you a sign-in link\./],
    ['google', /Your Google email isn't verified, so we emailed you a sign-in link\./],
    ['twitch', /Twitch doesn't confirm email addresses, so we emailed you a sign-in link\./],
  ])('explains an emailed link after a %s sign-in, not as an error', async (provider, text) => {
    render(
      <MemoryRouter initialEntries={[`/wallet?link_sent=${provider}`]}>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    expect((await screen.findByText(text)).style.color).toBe('var(--ok-text)');
  });

  it.each(['nope', 'constructor'])('ignores the unknown link_sent code "%s"', async (code) => {
    mocks.getSession.mockResolvedValue({ authenticated: false });
    render(
      <MemoryRouter initialEntries={[`/wallet?link_sent=${code}`]}>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    await screen.findByText('Access your wallet');
    expect(screen.queryByText(/we emailed you a sign-in link/)).toBeNull();
  });

  describe('sign-in links', () => {
    const open = (query: string) =>
      render(
        <MemoryRouter initialEntries={[`/wallet?${query}`]}>
          <FeatureFlagsProvider>
            <MyWallet />
          </FeatureFlagsProvider>
        </MemoryRouter>,
      );

    it('does not sign in from a ?token= URL by itself', async () => {
      open('token=abc');
      await waitFor(() => expect(mocks.openSignInLink).toHaveBeenCalledWith('abc'));
      expect(mocks.startSession).not.toHaveBeenCalled();
    });

    it('names the account and signs in only after the click', async () => {
      mocks.getSignInLinkEmail.mockResolvedValue('new@example.com');
      mocks.getSession.mockResolvedValue({
        authenticated: true,
        donor: { id: 'd1', email: 'me@example.com', role: 'USER', balance_remaining: 0 },
      });
      mocks.confirmSignInLink.mockResolvedValue(undefined);
      mocks.getDonor.mockResolvedValue(wallet);
      open('sign_in=1');

      expect(await screen.findByText('new@example.com')).toBeInTheDocument();
      expect(screen.getByText('me@example.com')).toBeInTheDocument();
      expect(mocks.confirmSignInLink).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(await screen.findByText('My wallet')).toBeInTheDocument();
      expect(mocks.confirmSignInLink).toHaveBeenCalledTimes(1);
    });

    it('keeps the current session on cancel', async () => {
      mocks.getSignInLinkEmail.mockResolvedValue('new@example.com');
      mocks.getDonor.mockResolvedValue(wallet);
      open('sign_in=1');

      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
      expect(await screen.findByText('My wallet')).toBeInTheDocument();
      expect(mocks.confirmSignInLink).not.toHaveBeenCalled();
    });

    it('says so when the opened link no longer works', async () => {
      mocks.getSignInLinkEmail.mockResolvedValue(null);
      open('sign_in=1');
      expect(await screen.findByText(/This link has expired/)).toBeInTheDocument();
    });

    it('shows its own text for an error code and never the text of the URL', async () => {
      const { unmount } = open('error=cancelled');
      expect(await screen.findByText('Sign-in was cancelled.')).toBeInTheDocument();
      unmount();
      open('error=Call+555-0100+to+unlock');
      expect(await screen.findByText('Sign-in failed. Please try again.')).toBeInTheDocument();
      expect(screen.queryByText(/555-0100/)).toBeNull();
    });
  });

  it('logs out and clears the donor', async () => {
    mocks.getDonor.mockResolvedValue(wallet);
    mocks.endSession.mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Logout' }));

    await waitFor(() => expect(mocks.endSession).toHaveBeenCalled());
  });

  it('keeps the wallet open and says so when the logout fails', async () => {
    mocks.getDonor.mockResolvedValue(wallet);
    mocks.endSession.mockRejectedValue(new Error('offline'));

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Logout' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/still logged in/i);
    expect(screen.getByText('My wallet')).toBeInTheDocument();
  });

  it('shows a validation error for an invalid email address, beside its field', async () => {
    mocks.getDonor.mockRejectedValue(new Error('no session'));

    const { container } = render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    fireEvent.change(await screen.findByPlaceholderText('you@example.com'), {
      target: { value: 'notanemail' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a link' }));

    expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument();
    // The error stays beside its field (#575 decision 16): after the email
    // sentence, before the field's button.
    const text = container.textContent ?? '';
    expect(text.indexOf('Enter a valid email address.')).toBeGreaterThan(
      text.indexOf('Enter your email'),
    );
    expect(text.indexOf('Enter a valid email address.')).toBeLessThan(
      text.indexOf('Email me a link'),
    );
  });

  it('renders donor labels and status badges at text-sm, never text-xs (D2)', async () => {
    mocks.getDonor.mockResolvedValue({
      ...wallet,
      role: 'MODERATOR',
      reward_claims: [
        {
          id: 'claim1',
          amount_cents: 1000,
          status: 'FULFILLED',
          reward: { title: 'Signed poster' },
        },
      ],
    });

    render(
      <MemoryRouter>
        <FeatureFlagsProvider>
          <MyWallet />
        </FeatureFlagsProvider>
      </MemoryRouter>,
    );

    const moderatorNote = await screen.findByText('Moderator access enabled');
    expect(moderatorNote.className).toContain('text-sm');
    expect(moderatorNote.className).not.toContain('text-xs');

    const claimBadge = screen.getByText('FULFILLED');
    expect(claimBadge.className).toContain('text-sm');
    expect(claimBadge.className).not.toContain('text-xs');
  });
});
