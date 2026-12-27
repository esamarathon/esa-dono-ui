import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { DraftPledgeProvider } from '../../src/context/DraftPledgeContext';
import MyWallet from '../../src/pages/MyWallet';
import type { CreditAmounts, CreditEvent } from '@dono/shared';
vi.mock('../../src/api/donor', () => ({
  getDonor: vi.fn(),
  getSession: vi.fn(),
  getPoolCredits: vi.fn(),
  getPoolCreditEvent: vi.fn(),
  applyPoolCredits: vi.fn(),
  requestToken: vi.fn(),
}));
vi.mock('../../src/api/rewards', () => ({ getRewards: vi.fn().mockResolvedValue([]) }));
vi.mock('../../src/api/polls', () => ({ getPolls: vi.fn().mockResolvedValue([]) }));
vi.mock('../../src/api/targets', () => ({ getTargets: vi.fn().mockResolvedValue([]) }));
vi.mock('../../src/api/channels', () => ({
  getChannels: vi
    .fn()
    .mockResolvedValue([{ id: 'c1', name: 'Main', slug: 'main', event_id: 'e1', is_active: true }]),
}));
vi.mock('../../src/api/pledge', () => ({
  getDefaultTargetPreview: vi.fn().mockResolvedValue({ target: null }),
  reconcilePledge: vi.fn(),
}));
vi.mock('../../src/lib/tracing', () => ({ track: vi.fn(), identifyDonor: vi.fn() }));
import {
  getDonor,
  getSession,
  getPoolCredits,
  getPoolCreditEvent,
  applyPoolCredits,
} from '../../src/api/donor';
function creditScenario({
  walletCents,
  outstandingCents,
  availableCents,
  rewardPriceCents,
  rewardStock,
  pollHistoryCents,
  rewardType = 'DIGITAL',
  customTypeLabel = null,
  rewardTitle = 'Digital reward',
  maxPerAccount = null,
  remainingPerAccount = null,
  rewardVariants = undefined,
}: Readonly<{
  walletCents: number;
  outstandingCents: CreditAmounts;
  availableCents: CreditAmounts;
  rewardPriceCents: number;
  rewardStock: number;
  pollHistoryCents: number;
  rewardType?: string;
  customTypeLabel?: string | null;
  rewardTitle?: string;
  maxPerAccount?: number | null;
  remainingPerAccount?: number | null;
  rewardVariants?: {
    id: string;
    options: string;
    sort_order: number;
    remaining: number | null;
    is_active: boolean;
    remaining_per_account?: number | null;
  }[];
}>) {
  const event: CreditEvent = {
    event: { id: 'e1', name: 'ESA Summer', slug: 'summer', ended_at: null },
    outstanding_cents: outstandingCents,
    available_cents: availableCents,
    reasons: { reward: null, poll: null, target: null },
    catalog: {
      rewards: [
        {
          id: 'r1',
          title: rewardTitle,
          cost_cents: rewardPriceCents,
          type: rewardType,
          remaining: rewardStock,
          custom_type_label: customTypeLabel,
          max_per_account: maxPerAccount,
          remaining_per_account: remainingPerAccount,
          variants: rewardVariants,
          channel: null,
        },
      ],
      polls: [
        {
          id: 'p1',
          title: 'Runner choice',
          channel: { id: 'c2', name: 'Side stream', slug: 'side' },
          total_votes_cents: 0,
          options: [{ id: 'o1', label: 'Glitch', votes_cents: 0 }],
        },
      ],
      targets: [
        { id: 'g1', title: 'Bonus run', channel: null, current_cents: 0, target_cents: 10000 },
      ],
    },
    history:
      pollHistoryCents > 0
        ? [
            {
              id: 'credit1',
              donation_id: 'donation1',
              category: 'poll',
              amount_cents: pollHistoryCents,
              remaining_cents: pollHistoryCents,
              created_at: '2026-01-01',
              cleared_at: null,
              origin: { kind: 'vote', id: 'v1', title: 'Old poll' },
              redemptions: [],
            },
          ]
        : [],
  };
  vi.mocked(getDonor).mockResolvedValue({
    id: 'd1',
    email: 'donor@example.com',
    balance_remaining: walletCents,
    total_donated: 0,
    donations: [],
    reward_claims: [],
    poll_votes: [],
    fund_contributions: [],
    custom_entries: [],
  });
  vi.mocked(getPoolCredits).mockResolvedValue({
    wallet_credit_cents: walletCents,
    events: [event],
  });
  vi.mocked(getPoolCreditEvent).mockResolvedValue(event);
  return event;
}
function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/wallet']}>
      <DraftPledgeProvider>
        <Link to="/away">leave page</Link>
        <Link to="/wallet">credits page</Link>
        <Routes>
          <Route path="/wallet" element={<MyWallet />} />
          <Route path="/away" element={<p>Away</p>} />
        </Routes>
      </DraftPledgeProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(applyPoolCredits).mockReset();
  // MyWallet checks in via the always-200 session probe first (issue #135).
  vi.mocked(getSession).mockResolvedValue({
    authenticated: true,
    donor: { id: 'd1', email: 'donor@example.com', role: 'USER', balance_remaining: 0 },
  });
});
it('unconfirmed choices clear on leaving/re-entering under the same real provider', async () => {
  creditScenario({
    walletCents: 0,
    outstandingCents: { reward: 0, poll: 1000, target: 0 },
    availableCents: { reward: 0, poll: 1000, target: 0 },
    rewardPriceCents: 1000,
    rewardStock: 1,
    pollHistoryCents: 1000,
  });
  renderPage();
  fireEvent.change(await screen.findByLabelText('Glitch amount'), { target: { value: '0.02' } });
  fireEvent.click(screen.getByRole('button', { name: 'Set Glitch' }));
  fireEvent.click(screen.getByRole('link', { name: 'leave page' }));
  await screen.findByText('Away');
  fireEvent.click(screen.getByRole('link', { name: 'credits page' }));
  expect(await screen.findByLabelText('Glitch amount')).toHaveValue('');
  expect(localStorage.getItem('donation_draft_v1')).toBeNull();
  expect(applyPoolCredits).not.toHaveBeenCalled();
});
it('stale batch error applies nothing in the page and requires a refreshed review', async () => {
  creditScenario({
    walletCents: 0,
    outstandingCents: { reward: 1000, poll: 0, target: 0 },
    availableCents: { reward: 1000, poll: 0, target: 0 },
    rewardPriceCents: 1000,
    rewardStock: 1,
    pollHistoryCents: 0,
  });
  vi.mocked(applyPoolCredits).mockRejectedValueOnce({
    response: { status: 409, data: { error: 'Reward price changed; refresh and review' } },
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Add Digital reward' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review 1 pick' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply credits' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Reward price changed');
  expect(screen.getByRole('button', { name: 'Apply credits' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh and review again' }));
  await waitFor(() =>
    expect(screen.getByLabelText('Digital reward quantity')).toHaveTextContent('0'),
  );
  expect(screen.queryByRole('button', { name: 'Apply credits' })).not.toBeInTheDocument();
});
it('lost response retains the frozen batch key and choices for a safe retry', async () => {
  creditScenario({
    walletCents: 0,
    outstandingCents: { reward: 1000, poll: 0, target: 0 },
    availableCents: { reward: 1000, poll: 0, target: 0 },
    rewardPriceCents: 1000,
    rewardStock: 1,
    pollHistoryCents: 0,
  });
  vi.mocked(applyPoolCredits)
    .mockRejectedValueOnce(new Error('Lost response'))
    .mockResolvedValue({
      batch_id: 'batch1',
      spent_cents: { reward: 1000, poll: 0, target: 0 },
      claim_ids: ['claim1'],
      vote_ids: [],
      contribution_ids: [],
      donation_ids: ['donation1'],
    });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Add Digital reward' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review 1 pick' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply credits' }));
  await screen.findByText(/response was not confirmed/);
  expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Apply credits' }));
  await screen.findByText(/Credits applied/);
  expect(vi.mocked(applyPoolCredits).mock.calls[1]).toEqual(
    vi.mocked(applyPoolCredits).mock.calls[0],
  );
});
it('positive credit with no eligible item remains visible with its reason and Wallet stays separate', async () => {
  const event = creditScenario({
    walletCents: 123,
    outstandingCents: { reward: 34, poll: 1000, target: 0 },
    availableCents: { reward: 34, poll: 1000, target: 0 },
    rewardPriceCents: 1000,
    rewardStock: 1,
    pollHistoryCents: 1000,
  });
  vi.mocked(getPoolCreditEvent).mockResolvedValue({
    ...event,
    catalog: { rewards: [], polls: [], targets: [] },
    reasons: {
      reward: 'No affordable open non-physical reward; the remainder stays credit.',
      poll: 'No open incentive accepts this category; your credit remains available.',
      target: null,
    },
  });
  renderPage();
  expect(await screen.findByText(/No affordable open/)).toBeInTheDocument();
  expect(screen.getByLabelText('Mobile credit balances')).toHaveTextContent('Rewards $0.34 left');
  expect(screen.getByText(/Wallet credit \$1.23/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Apply credits' })).not.toBeInTheDocument();
});
it('ended credits show positive recorded amounts and the conversion reason without permitting another spend', async () => {
  const event = creditScenario({
    walletCents: 0,
    outstandingCents: { reward: 1000, poll: 1000, target: 1000 },
    availableCents: { reward: 0, poll: 0, target: 0 },
    rewardPriceCents: 1000,
    rewardStock: 1,
    pollHistoryCents: 1000,
  });
  vi.mocked(getPoolCreditEvent).mockResolvedValue({
    ...event,
    event: { ...event.event, ended_at: '2026-01-02' },
    reasons: {
      reward: 'Event ended: reward Pool credit expired.',
      poll: 'Event ended: this Pool credit is now Unused pool money.',
      target: 'Event ended: this Pool credit is now Unused pool money.',
    },
  });
  renderPage();
  expect(await screen.findByText(/reward Pool credit expired/)).toHaveTextContent(
    '$10.00 recorded Pool credit',
  );
  const button = screen.getByRole('button', { name: 'Add Digital reward' });
  expect(button).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Apply credits' })).not.toBeInTheDocument();
});
it('invalid fractional-cent input and over-budget allocations cannot be reviewed', async () => {
  creditScenario({
    walletCents: 0,
    outstandingCents: { reward: 0, poll: 1000, target: 0 },
    availableCents: { reward: 0, poll: 1000, target: 0 },
    rewardPriceCents: 1000,
    rewardStock: 1,
    pollHistoryCents: 1000,
  });
  renderPage();
  const input = await screen.findByLabelText('Glitch amount');
  fireEvent.change(input, { target: { value: '0.001' } });
  fireEvent.click(screen.getByRole('button', { name: 'Set Glitch' }));
  expect(screen.getByRole('alert')).toHaveTextContent('at most two decimal places');
  fireEvent.change(input, { target: { value: '10.01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Set Glitch' }));
  expect(screen.getByRole('button', { name: 'Review 1 pick' })).toBeDisabled();
});
it('whole reward minus/plus stops at one unit of stock while credit can fund two', async () => {
  creditScenario({
    walletCents: 0,
    outstandingCents: { reward: 2000, poll: 0, target: 0 },
    availableCents: { reward: 2000, poll: 0, target: 0 },
    rewardPriceCents: 1000,
    rewardStock: 1,
    pollHistoryCents: 0,
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Add Digital reward' }));
  expect(screen.getByRole('button', { name: 'Add Digital reward' })).toBeDisabled();
  expect(screen.getByLabelText('Digital reward quantity')).toHaveTextContent('1');
  expect(screen.getByLabelText('Mobile credit balances')).toHaveTextContent('Rewards $10.00 left');
  fireEvent.click(screen.getByRole('button', { name: 'Remove Digital reward' }));
  expect(screen.getByLabelText('Digital reward quantity')).toHaveTextContent('0');
  expect(screen.getByRole('button', { name: 'Remove Digital reward' })).toBeDisabled();
});
it('whole reward units stop at category credit while multiple units remain in stock', async () => {
  creditScenario({
    walletCents: 0,
    outstandingCents: { reward: 1000, poll: 0, target: 0 },
    availableCents: { reward: 1000, poll: 0, target: 0 },
    rewardPriceCents: 1000,
    rewardStock: 3,
    pollHistoryCents: 0,
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Add Digital reward' }));
  expect(screen.getByText('3 left')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add Digital reward' })).toBeDisabled();
  expect(screen.getByLabelText('Digital reward quantity')).toHaveTextContent('1');
  expect(screen.getByLabelText('Mobile credit balances')).toHaveTextContent('Rewards $0.00 left');
  fireEvent.click(screen.getByRole('button', { name: 'Remove Digital reward' }));
  expect(screen.getByRole('button', { name: 'Add Digital reward' })).toBeEnabled();
  expect(screen.getByLabelText('Digital reward quantity')).toHaveTextContent('0');
});
it('routed real provider: visible set/max and whole units, one review/apply, history and mobile bar, without changing ordinary draft', async () => {
  creditScenario({
    walletCents: 123,
    outstandingCents: { reward: 1000, poll: 1000, target: 1000 },
    availableCents: { reward: 1000, poll: 1000, target: 1000 },
    rewardPriceCents: 1000,
    rewardStock: 1,
    pollHistoryCents: 1000,
  });
  vi.mocked(applyPoolCredits).mockResolvedValue({
    batch_id: 'batch1',
    spent_cents: { reward: 1000, poll: 1, target: 1000 },
    claim_ids: ['claim1'],
    vote_ids: ['vote1'],
    contribution_ids: ['contribution1'],
    donation_ids: ['donation1'],
  });
  const draft = JSON.stringify({
    id: 'draft-one',
    updatedAt: Date.now(),
    amountCents: 1000,
    selections: [],
    channelId: 'c1',
    eventSlug: null,
    path: '/donate',
    comment: 'Keep draft',
    displayName: 'Name',
    lastStep: 'review',
    tab: 'targets',
    pendingToken: null,
  });
  localStorage.setItem('donation_draft_v1', draft);
  renderPage();
  expect(await screen.findByText('Use your credits')).toBeInTheDocument();
  await screen.findByLabelText('Glitch amount');
  expect(screen.getByLabelText('Mobile credit balances')).toHaveClass(
    'sticky',
    'top-[var(--nav-bottom)]',
  );
  expect(screen.getByLabelText('Credit balances')).toHaveClass(
    'lg:sticky',
    'lg:top-[calc(var(--nav-bottom)+16px)]',
  );
  fireEvent.change(screen.getByLabelText('Glitch amount'), { target: { value: '0.01' } });
  fireEvent.click(screen.getByRole('button', { name: 'Set Glitch' }));
  fireEvent.click(screen.getByRole('button', { name: 'Max Bonus run' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add Digital reward' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review 3 picks' }));
  expect(screen.getAllByRole('button', { name: 'Apply credits' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Apply credits' }));
  await waitFor(() => expect(applyPoolCredits).toHaveBeenCalledTimes(1));
  const request = vi.mocked(applyPoolCredits).mock.calls[0]![1];
  expect(request.selections).toEqual(
    expect.arrayContaining([
      { kind: 'POLL_VOTE', poll_id: 'p1', target_id: 'o1', amount_cents: 1 },
      { kind: 'TARGET', target_id: 'g1', amount_cents: 1000 },
      {
        kind: 'REWARD',
        target_id: 'r1',
        variant_id: null,
        quantity: 1,
        unit_price_cents: 1000,
        reward_type: 'DIGITAL',
      },
    ]),
  );
  expect(localStorage.getItem('donation_draft_v1')).toBe(draft);
  expect(await screen.findByText(/Credits applied/)).toBeInTheDocument();
  fireEvent.click(screen.getByText('Where your credit came from'));
  expect(screen.getByText(/Old poll/)).toBeInTheDocument();
});

it('collects the claim answer for a labeled CUSTOM reward and carries it per claim (#78)', async () => {
  creditScenario({
    walletCents: 0,
    outstandingCents: { reward: 1000, poll: 0, target: 0 },
    availableCents: { reward: 1000, poll: 0, target: 0 },
    rewardPriceCents: 1000,
    rewardStock: 2,
    pollHistoryCents: 0,
    rewardType: 'CUSTOM',
    customTypeLabel: 'Your game pick',
    rewardTitle: 'Pick the Next Game',
  });
  vi.mocked(applyPoolCredits).mockResolvedValue({
    batch_id: 'batch1',
    spent_cents: { reward: 1000, poll: 0, target: 0 },
    claim_ids: ['claim1'],
    vote_ids: [],
    contribution_ids: [],
    donation_ids: [],
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Add Pick the Next Game' }));
  expect(screen.getByText('Your game pick')).toBeInTheDocument();
  expect(screen.queryByText('(optional)')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Add reward' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/Your game pick is required/);
  expect(screen.getByText(/Add: Pick the Next Game/)).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Your game pick'), { target: { value: 'Celeste' } });
  expect(screen.getByText('7 / 200')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Add reward' }));

  fireEvent.click(await screen.findByRole('button', { name: 'Review 1 pick' }));
  fireEvent.click(screen.getByRole('button', { name: 'Apply credits' }));
  await waitFor(() => expect(applyPoolCredits).toHaveBeenCalledTimes(1));
  const request = vi.mocked(applyPoolCredits).mock.calls[0]![1];
  expect(request.selections).toEqual([
    {
      kind: 'REWARD',
      target_id: 'r1',
      variant_id: null,
      quantity: 1,
      unit_price_cents: 1000,
      reward_type: 'CUSTOM',
      claim_data: { data: 'Celeste' },
    },
  ]);
});

it("caps the spend stepper by the donor's remaining per-account allowance (#67)", async () => {
  creditScenario({
    walletCents: 0,
    outstandingCents: { reward: 5000, poll: 0, target: 0 },
    availableCents: { reward: 5000, poll: 0, target: 0 },
    rewardPriceCents: 1000,
    rewardStock: 10,
    pollHistoryCents: 0,
    maxPerAccount: 2,
    remainingPerAccount: 1,
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Add Digital reward' }));
  // One unit of allowance: the stepper stops there, whatever the stock says.
  expect(screen.getByRole('button', { name: 'Add Digital reward' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Remove Digital reward' })).toBeEnabled();
});

it('applies the per-account allowance per variant unit, not across them (#67)', async () => {
  creditScenario({
    walletCents: 0,
    outstandingCents: { reward: 5000, poll: 0, target: 0 },
    availableCents: { reward: 5000, poll: 0, target: 0 },
    rewardPriceCents: 1000,
    rewardStock: 10,
    pollHistoryCents: 0,
    maxPerAccount: 5,
    rewardVariants: [
      {
        id: 'v-capped',
        options: '{"size":"Large"}',
        sort_order: 0,
        remaining: 10,
        is_active: true,
        remaining_per_account: 1,
      },
      {
        id: 'v-open',
        options: '{"size":"Small"}',
        sort_order: 1,
        remaining: 10,
        is_active: true,
        remaining_per_account: null,
      },
    ],
  });
  renderPage();
  const adds = await screen.findAllByRole('button', { name: 'Add Digital reward' });
  fireEvent.click(adds[0]!);
  const after = screen.getAllByRole('button', { name: 'Add Digital reward' });
  expect(after[0]).toBeDisabled();
  expect(after[1]).toBeEnabled();
});
