import { describe, it, expect, vi, beforeEach } from 'vitest';
import { planPledge } from '@dono/shared';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  getPledge: vi.fn(),
  reconcilePledge: vi.fn(),
  cancelPledge: vi.fn(),
  isSessionActive: vi.fn(),
  track: vi.fn(),
}));

vi.mock('../../src/api/pledge', () => ({
  getPledge: mocks.getPledge,
  reconcilePledge: mocks.reconcilePledge,
  cancelPledge: mocks.cancelPledge,
}));
vi.mock('../../src/utils/authToken', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/authToken')>()),
  isSessionActive: mocks.isSessionActive,
}));
vi.mock('../../src/lib/tracing', () => ({ track: mocks.track }));

import PledgeReturn from '../../src/pages/PledgeReturn';
import { useReceiptEvent } from '../../src/lib/navbarEvent';

const fulfilledPledge = {
  format: 'LEGACY',
  status: 'FULFILLED',
  payment_state: 'FULFILLED',
  total_cents: 1000,
  expires_at: '2099-01-01T00:00:00Z',
  items: [{ id: 'i1', kind: 'REWARD', target_id: 'r1', amount_cents: 1000 }],
  plan: planPledge({ pledge_amount_cents: 1000, selections: [], available_wallet_cents: null }),
  comment: null,
  display_name: null,
  channel_id: null,
  event_name: null,
  event_slug: null,
};

/** Shows the receipt Event pin the navbar total reads (#581). */
function PinProbe() {
  const event = useReceiptEvent();
  return <span data-testid="pin">{event ? `${event.name} (${event.slug})` : 'none'}</span>;
}

function renderWithToken(token: string) {
  return render(
    <MemoryRouter initialEntries={[`/pledge/${token}`]}>
      <Routes>
        <Route path="/pledge/:token" element={<PledgeReturn />} />
        <Route path="/wallet" element={<div>wallet page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('PledgeReturn', () => {
  it('keeps overdue processing read-only rather than treating a local deadline as non-payment', async () => {
    const pending = {
      ...fulfilledPledge,
      format: 'POOLED',
      pledge_amount_cents: 1000,
      status: 'OPEN',
      payment_state: 'PROCESSING',
      expires_at: '2000-01-01',
    };
    mocks.getPledge.mockResolvedValue(pending);
    mocks.reconcilePledge.mockResolvedValue(pending);
    renderWithToken('processing');
    expect(await screen.findByText(/Processing your donation/)).toBeInTheDocument();
    expect(screen.queryByText(/This donation has expired/)).not.toBeInTheDocument();
  });

  it.each(['PAYMENT_REVIEW', 'LEGACY_PAID'])(
    'does not call the original incentives fulfilled for %s',
    async (outcome) => {
      mocks.getPledge.mockResolvedValue({
        ...fulfilledPledge,
        status: outcome === 'LEGACY_PAID' ? 'EXPIRED' : outcome,
        payment_state: outcome,
      });
      renderWithToken('late');
      expect(
        await screen.findByText(/original incentives were not fulfilled/i),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Your donation has been fulfilled/)).not.toBeInTheDocument();
      expect(screen.queryByText('wallet page')).not.toBeInTheDocument();
    },
  );

  it('uses the distinct cancel return action before polling, without establishing authentication', async () => {
    const cancelled = {
      ...fulfilledPledge,
      format: 'POOLED',
      pledge_amount_cents: 1000,
      status: 'CANCELLED',
      payment_state: 'NON_PAYMENT',
    };
    mocks.cancelPledge.mockResolvedValue(cancelled);
    renderWithToken('cancel-token?cancelled=1');
    expect(await screen.findByText(/Non-payment confirmed/)).toBeInTheDocument();
    expect(mocks.cancelPledge).toHaveBeenCalledWith('cancel-token');
    expect(screen.queryByText('wallet page')).not.toBeInTheDocument();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isSessionActive.mockReturnValue(false);
  });

  it('shows an error when no token is provided', async () => {
    render(
      <MemoryRouter>
        <PledgeReturn />
      </MemoryRouter>,
    );

    expect(await screen.findByText('No donation token provided.')).toBeInTheDocument();
  });

  it('renders the fulfilled state with items and stays put when logged out', async () => {
    mocks.getPledge.mockResolvedValue(fulfilledPledge);

    renderWithToken('tok123');

    expect(await screen.findByText(/Your donation has been fulfilled/)).toBeInTheDocument();
    expect(screen.getByText('Reward')).toBeInTheDocument();
    expect(screen.getAllByText('$10.00')).toHaveLength(1);
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByText('wallet page')).not.toBeInTheDocument();
  });

  it('renders the fulfilled message as plain text with a check icon and announces it (#575 decision 9)', async () => {
    mocks.getPledge.mockResolvedValue(fulfilledPledge);

    renderWithToken('tok123');

    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent(/Your donation has been fulfilled/);
    const icon = status.querySelector('svg');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    // No tinted box: nothing in the fulfilled message paints a background.
    expect(status.querySelector('[style*="background"]')).toBeNull();
  });

  it.each([
    { payment_state: 'PROCESSING', text: /Processing your donation/ },
    { payment_state: 'PAYMENT_REVIEW', text: /original incentives were not fulfilled/ },
    { payment_state: 'NON_PAYMENT', text: /Non-payment confirmed/ },
  ])(
    'announces the $payment_state state and keeps its box (#575 decision 9)',
    async ({ payment_state, text }) => {
      const pending = {
        ...fulfilledPledge,
        status: payment_state === 'NON_PAYMENT' ? 'EXPIRED' : payment_state,
        payment_state,
      };
      mocks.getPledge.mockResolvedValue(pending);
      mocks.reconcilePledge.mockResolvedValue(pending);

      renderWithToken('tok123');

      const status = await screen.findByRole('status');
      expect(status).toHaveTextContent(text);
      expect(status.querySelector('[style*="background"]')).not.toBeNull();
    },
  );

  it('renders the expired state', async () => {
    mocks.getPledge.mockResolvedValue({
      ...fulfilledPledge,
      status: 'EXPIRED',
      payment_state: 'NON_PAYMENT',
    });

    renderWithToken('tok123');

    expect(await screen.findByText(/This donation has expired/)).toBeInTheDocument();
  });

  it('renders the receipt with the generic target line and never a preview warning (#575)', async () => {
    mocks.getPledge.mockResolvedValue({
      ...fulfilledPledge,
      format: 'POOLED',
      pledge_amount_cents: 1000,
      items: [],
      plan: planPledge({ pledge_amount_cents: 1000, selections: [], available_wallet_cents: null }),
    });
    renderWithToken('tok123');
    // The API returns the plan confirmed at checkout, not where the money
    // went: the target line is always the generic one (#575 decision 8).
    expect(await screen.findByTestId('review-target-line')).toHaveTextContent(
      "Your donation also helps fund this stream's targets.",
    );
    expect(screen.queryByText(/live preview unavailable/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Unused/i)).not.toBeInTheDocument();
  });

  it('follows the review rules on the receipt: picked sections and split rows (#575)', async () => {
    const plan = planPledge({
      pledge_amount_cents: 1000,
      available_wallet_cents: null,
      selections: [
        {
          kind: 'POLL_VOTE',
          target_id: 'o1',
          poll_id: 'p1',
          amount_cents: 500,
          insertion_order: 0,
        },
      ],
    });
    mocks.getPledge.mockResolvedValue({
      ...fulfilledPledge,
      format: 'POOLED',
      pledge_amount_cents: 1000,
      items: [],
      // The server stores the plan with display labels captured at plan time.
      plan: { ...plan, selections: plan.selections.map((s) => ({ ...s, label: 'Runner' })) },
    });
    renderWithToken('tok123');
    const polls = await screen.findByRole('region', { name: 'Polls review' });
    expect(polls).toHaveTextContent('Runner$10.00');
    expect(within(polls).getByTestId('review-row-split')).toHaveTextContent(
      'Your pick: $5.00Rest of your donation: +$5.00',
    );
    expect(screen.queryByRole('region', { name: 'Targets review' })).not.toBeInTheDocument();
    expect(screen.queryByText(/can close before your payment completes/i)).not.toBeInTheDocument();
  });

  it('navigates straight to the wallet when the browser already has an active session', async () => {
    // A returning, already-logged-in donor shouldn't have to click the magic
    // link again for their 2nd/3rd/... donation.
    mocks.getPledge.mockResolvedValue(fulfilledPledge);
    mocks.isSessionActive.mockReturnValue(true);

    renderWithToken('tok123');

    expect(await screen.findByText('wallet page')).toBeInTheDocument();
  });

  it('never auto-authenticates from a pledge return, even when fulfilled (account takeover guard, #48)', async () => {
    // Regression: no code path here may establish a session. The only way to
    // get a session for a fresh or logged-out donor is clicking the emailed
    // magic link, which proves ownership of the inbox — pledge-token
    // possession alone must never be enough to log in as the pledge's donor.
    mocks.getPledge.mockResolvedValue(fulfilledPledge);
    mocks.isSessionActive.mockReturnValue(false);

    renderWithToken('tok123');

    await screen.findByText(/Your donation has been fulfilled/);
    expect(screen.queryByText('wallet page')).not.toBeInTheDocument();
  });

  it("pins the navbar to the donation's own Event (#581 decisions 4 and 6)", async () => {
    mocks.getPledge.mockResolvedValue({
      ...fulfilledPledge,
      event_name: 'Old Event',
      event_slug: 'old-event',
    });
    render(
      <MemoryRouter initialEntries={['/pledge/tok']}>
        <PinProbe />
        <Routes>
          <Route path="/pledge/:token" element={<PledgeReturn />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Old Event (old-event)')).toBeVisible();
  });

  it('pins nothing when the pledge has no Event (decision 6)', async () => {
    mocks.getPledge.mockResolvedValue(fulfilledPledge);
    render(
      <MemoryRouter initialEntries={['/pledge/tok']}>
        <PinProbe />
        <Routes>
          <Route path="/pledge/:token" element={<PledgeReturn />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText(/Your donation has been fulfilled/);
    expect(screen.getByTestId('pin')).toHaveTextContent('none');
  });
});
