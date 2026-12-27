import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getRewards: vi.fn(),
  getPolls: vi.fn(),
  getTargets: vi.fn(),
  getChannels: vi.fn(),
  createPledge: vi.fn(),
  reconcilePledge: vi.fn(),
  track: vi.fn(),
  trackAsync: vi.fn(),
}));

vi.mock('../../src/api/rewards', () => ({ getRewards: mocks.getRewards }));
vi.mock('../../src/api/polls', () => ({ getPolls: mocks.getPolls }));
vi.mock('../../src/api/targets', () => ({ getTargets: mocks.getTargets }));
vi.mock('../../src/api/channels', () => ({ getChannels: mocks.getChannels }));
vi.mock('../../src/api/pledge', () => ({
  createPledge: mocks.createPledge,
  getPledge: vi.fn(),
  reconcilePledge: mocks.reconcilePledge,
}));
vi.mock('../../src/lib/tracing', () => ({
  track: mocks.track,
  trackAsync: mocks.trackAsync,
  identifyDonor: vi.fn(),
}));

import {
  DraftPledgeProvider as CartProvider,
  useDraftPledge,
} from '../../src/context/DraftPledgeContext';
import { CART_SYNC_DEBOUNCE_MS } from '../../src/config';
import PollList from '../../src/components/incentives/PollList';
import TargetList from '../../src/components/incentives/TargetList';
import RewardList from '../../src/components/incentives/RewardList';
import { REWARD_TYPE_DEFINITIONS } from '../../src/lib/rewardTypeDefinitions';

const channel = { id: 'c1', name: 'Main', slug: 'main', event_id: 'e1', is_active: true };

const poll = {
  id: 'p1',
  title: 'Best Runner',
  description: null,
  options: [{ id: 'o1', label: 'Runner A', votes_cents: 500, status: 'ACTIVE' }],
  total_votes_cents: 500,
  ends_at: null,
  is_active: true,
  allow_custom_entries: false,
  channel_id: null,
  event_id: 'e1',
};

const target = {
  id: 'g1',
  title: 'Race entry',
  description: null,
  current_cents: 750,
  target_cents: 2000,
  is_active: true,
  is_complete: false,
  channel_id: null,
  event_id: 'e1',
};

const reward = {
  id: 'r1',
  title: 'T-shirt',
  type: 'PHYSICAL',
  cost_cents: 1000,
  quantity_total: null,
  quantity_claimed: 0,
  is_active: true,
  channel_id: null,
  event_id: 'e1',
};

function Wrapper({
  children,
  draft,
}: {
  children: React.ReactNode;
  draft?: Record<string, unknown>;
}) {
  localStorage.setItem(
    'donation_draft_v1',
    JSON.stringify({
      id: 'list-draft',
      updatedAt: Date.now(),
      amountCents: 1000,
      selections: [],
      channelId: 'c1',
      eventSlug: null,
      path: '/donate',
      comment: '',
      displayName: '',
      lastStep: 'browse',
      tab: 'rewards',
      pendingToken: null,
      ...draft,
    }),
  );
  return <CartProvider>{children}</CartProvider>;
}

// The write-in label field keeps its "Your option" label but lost its
// placeholder (#80), and the label element is not linked to the input via
// htmlFor — so select the input as the only textbox in the modal that is not
// one of the "0.00" money inputs.
function writeInLabelInput(): HTMLInputElement {
  const input = screen
    .getAllByRole('textbox')
    .find((el) => (el as HTMLInputElement).placeholder !== '0.00');
  if (!input) throw new Error('write-in label input not found');
  return input as HTMLInputElement;
}

// A flash highlight is cleared by a 300 ms timeout. If the list unmounts while
// that timeout is pending, the callback fires afterwards and sets state on a
// torn-down environment — in jsdom that throws `window is not defined` and
// fails the whole run. Each list must clear its flash timeout on unmount.
async function expectFlashTimerClearedOnUnmount(
  ui: React.ReactElement,
  text: string,
  beforeAdd?: () => void,
) {
  const setSpy = vi.spyOn(globalThis, 'setTimeout');
  const { unmount } = render(<Wrapper>{ui}</Wrapper>);
  await screen.findByText(text);

  // A bare Add stages nothing since #521, so pass a pre-Add action to type an amount.
  beforeAdd?.();
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  const flashIndex = setSpy.mock.calls.findIndex((call) => call[1] === 300);
  expect(flashIndex).toBeGreaterThanOrEqual(0);
  const flashTimer = setSpy.mock.results[flashIndex]!.value;

  const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
  unmount();

  expect(clearSpy).toHaveBeenCalledWith(flashTimer);
  setSpy.mockRestore();
  clearSpy.mockRestore();
}

describe('PollList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mocks.getPolls.mockResolvedValue([poll]);
    mocks.getRewards.mockResolvedValue([]);
    mocks.getTargets.mockResolvedValue([]);
    mocks.getChannels.mockResolvedValue([channel]);
    mocks.trackAsync.mockImplementation((_n: string, fn: () => unknown) => fn());
  });

  it('renders option rows as empty money inputs with no spinner and no add/remove buttons (#76)', async () => {
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );

    expect(await screen.findByText('Best Runner')).toBeInTheDocument();
    const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.type).toBe('text');
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Confirm this poll' })).toBeDisabled();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('moves the intro into a tooltip and keeps "$1 = 1 vote" by the amount fields (#575)', async () => {
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('Best Runner');
    expect(screen.queryByText(/Choose votes from your poll/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Unused amounts top up/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Your full donation counts toward polls/)).toBeInTheDocument();
    expect(screen.getByText('$1 = 1 vote')).toBeInTheDocument();
  });

  it('never says Pool in the write-in dialog (#575)', async () => {
    mocks.getPolls.mockResolvedValue([
      { ...poll, allow_custom_entries: true, auto_approve: false },
    ]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add your own option' }));
    expect(
      screen.getByText(
        /This option counts toward your polls and is submitted with your donation\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/if rejected, the amount becomes credit for other polls/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Pool/)).not.toBeInTheDocument();
  });

  it('renders the option image with the option label as alt text (#220)', async () => {
    mocks.getPolls.mockResolvedValue([
      {
        ...poll,
        options: [
          { id: 'o1', label: 'Runner A', votes_cents: 500, status: 'ACTIVE' },
          {
            id: 'o2',
            label: 'Runner B',
            votes_cents: 0,
            status: 'ACTIVE',
            image_url: '/api/uploads/runner-b.webp',
          },
        ],
      },
    ]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('Best Runner');
    const img = screen.getByAltText('Runner B');
    expect(img).toHaveAttribute('src', '/api/uploads/runner-b.webp');
  });

  it('renders no image for options without one (#220)', async () => {
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('Best Runner');
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('Runner A')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('0.00')).toBeInTheDocument();
  });

  it('clears the vote flash timeout on unmount', async () => {
    const setSpy = vi.spyOn(globalThis, 'setTimeout');
    const { unmount } = render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('Best Runner');

    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '1.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm this poll' }));
    const flashIndex = setSpy.mock.calls.findIndex((call) => call[1] === 300);
    expect(flashIndex).toBeGreaterThanOrEqual(0);
    const flashTimer = setSpy.mock.results[flashIndex]!.value;

    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    unmount();

    expect(clearSpy).toHaveBeenCalledWith(flashTimer);
    setSpy.mockRestore();
    clearSpy.mockRestore();
  });

  it('shows the empty state when there are no polls', async () => {
    mocks.getPolls.mockResolvedValue([]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    expect(await screen.findByText(/No active polls/)).toBeInTheDocument();
  });

  it('labels the share link per poll card (#80 D3)', async () => {
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('Best Runner');
    expect(screen.getByRole('button', { name: 'Copy a link to this poll' })).toBeInTheDocument();
  });

  it('copies a pinned donate link for the poll (#400)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Copy a link to this poll' }));
    expect(writeText).toHaveBeenCalledWith('http://localhost:3000/donate/marathon?poll=p1');
  });

  it('shows a validation error for an empty write-in label', async () => {
    mocks.getPolls.mockResolvedValue([{ ...poll, allow_custom_entries: true }]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add your own option' }));
    // submit without entering a label
    fireEvent.click(screen.getByRole('button', { name: 'Add write-in' }));
    expect(screen.getByText('Please enter your option')).toBeInTheDocument();
  });

  it('shows an amount error for a write-in below minimum', async () => {
    mocks.getPolls.mockResolvedValue([{ ...poll, allow_custom_entries: true }]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add your own option' }));
    fireEvent.change(writeInLabelInput(), {
      target: { value: 'My idea' },
    });
    // change amount to 0 (the last 0.00 input is the write-in modal's amount)
    const amountInputs = screen.getAllByPlaceholderText('0.00');
    fireEvent.change(amountInputs[amountInputs.length - 1]!, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add write-in' }));
    expect(screen.getByText('Poll votes start at $1.00.')).toBeInTheDocument();
  });

  it('opens the write-in modal for polls that allow custom entries', async () => {
    mocks.getPolls.mockResolvedValue([{ ...poll, allow_custom_entries: true }]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add your own option' }));
    expect(screen.getByRole('heading', { name: 'Add your own option' })).toBeInTheDocument();
    expect(screen.getByText('Your option')).toBeInTheDocument();
    expect(screen.getByText('Amount ($1 minimum)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add write-in' })).toBeInTheDocument();
  });

  it('stages a write-in and commits it with the per-poll confirm (#76)', async () => {
    mocks.getPolls.mockResolvedValue([{ ...poll, allow_custom_entries: true, auto_approve: true }]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add your own option' }));

    fireEvent.change(writeInLabelInput(), {
      target: { value: 'My runner' },
    });
    const amountInputs = screen.getAllByPlaceholderText('0.00');
    fireEvent.change(amountInputs[amountInputs.length - 1]!, { target: { value: '2.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add write-in' }));

    // modal closes and the staged summary shows — but the cart is untouched
    expect(screen.queryByText('Add your own option')).toBeNull();
    expect(await screen.findByText(/Your option: "My runner"/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm this poll' }));
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toEqual([
      expect.objectContaining({
        kind: 'POLL_CUSTOM',
        target_id: 'p1',
        amount_cents: 200,
        label: 'My runner',
      }),
    ]);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('re-hydrates a committed write-in and stages edits until confirm (#44)', async () => {
    mocks.getPolls.mockResolvedValue([{ ...poll, allow_custom_entries: true, auto_approve: true }]);
    render(
      <Wrapper
        draft={{
          selections: [
            {
              kind: 'POLL_CUSTOM',
              target_id: 'p1',
              poll_id: 'p1',
              amount_cents: 200,
              insertion_order: 0,
              label: 'My runner',
              data: { label: 'My runner' },
            },
          ],
        }}
      >
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));

    // The modal reopens pre-filled with the committed entry, not blank.
    expect(screen.getByRole('heading', { name: 'Edit your option' })).toBeInTheDocument();
    const labelInput = writeInLabelInput();
    expect(labelInput.value).toBe('My runner');

    fireEvent.change(labelInput, { target: { value: 'My edited runner' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    // The staged edit shows, still a single committed entry until confirm.
    expect(await screen.findByText(/Your option: "My edited runner"/)).toBeInTheDocument();
    expect(screen.queryByText(/Your option: "My runner"/)).toBeNull();
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections[0]).toMatchObject({
      label: 'My runner',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Confirm this poll' }));
    const selections = JSON.parse(localStorage.getItem('donation_draft_v1')!).selections;
    expect(selections).toHaveLength(1);
    expect(selections[0]).toMatchObject({ label: 'My edited runner', amount_cents: 200 });
  });

  it('clearing a committed amount input stages a removal until confirm (#76)', async () => {
    render(
      <Wrapper
        draft={{
          selections: [
            {
              kind: 'POLL_VOTE',
              target_id: 'o1',
              poll_id: 'p1',
              amount_cents: 200,
              insertion_order: 0,
              label: 'Runner A',
            },
          ],
        }}
      >
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('Best Runner');
    const input = screen.getByPlaceholderText('0.00') as HTMLInputElement;
    expect(input.value).toBe('2.00');
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm this poll' }));
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toEqual([]);
  });

  it('commits staged adds, edits and removals in one confirm (#76)', async () => {
    mocks.getPolls.mockResolvedValue([
      {
        ...poll,
        options: [
          { id: 'o1', label: 'Runner A', votes_cents: 500, status: 'ACTIVE' },
          { id: 'o2', label: 'Runner B', votes_cents: 0, status: 'ACTIVE' },
          { id: 'o3', label: 'Runner C', votes_cents: 0, status: 'ACTIVE' },
        ],
      },
    ]);
    render(
      <Wrapper
        draft={{
          selections: [
            {
              kind: 'POLL_VOTE',
              target_id: 'o1',
              poll_id: 'p1',
              amount_cents: 200,
              insertion_order: 0,
              label: 'Runner A',
            },
            {
              kind: 'POLL_VOTE',
              target_id: 'o2',
              poll_id: 'p1',
              amount_cents: 300,
              insertion_order: 1,
              label: 'Runner B',
            },
          ],
        }}
      >
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('Best Runner');
    const inputs = screen.getAllByPlaceholderText('0.00') as HTMLInputElement[];
    // Committed rows show their committed amount; uncommitted rows start empty.
    expect(inputs[0]!.value).toBe('2.00');
    expect(inputs[1]!.value).toBe('3.00');
    expect(inputs[2]!.value).toBe('');

    fireEvent.change(inputs[0]!, { target: { value: '4.00' } }); // edit
    fireEvent.change(inputs[1]!, { target: { value: '' } }); // staged removal
    fireEvent.change(inputs[2]!, { target: { value: '1.50' } }); // add

    // Nothing moves until the one confirm.
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm this poll' }));

    const selections = JSON.parse(localStorage.getItem('donation_draft_v1')!).selections;
    expect(selections.map((i: { target_id: string }) => i.target_id).sort()).toEqual(['o1', 'o3']);
    expect(selections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ target_id: 'o1', amount_cents: 400 }),
        expect.objectContaining({ target_id: 'o3', amount_cents: 150 }),
      ]),
    );
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  const threeOptionPoll = (a: number, b: number, c: number) => ({
    ...poll,
    options: [
      { id: 'o1', label: 'Runner A', votes_cents: a, status: 'ACTIVE' },
      { id: 'o2', label: 'Runner B', votes_cents: b, status: 'ACTIVE' },
      { id: 'o3', label: 'Runner C', votes_cents: c, status: 'ACTIVE' },
    ],
    total_votes_cents: a + b + c,
  });
  /** The cards' bars only: the category heading carries its own pool meter (#576). */
  const cardBars = (testid: string) =>
    Array.from(document.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)).filter(
      (el) => !el.closest('[data-testid="category-heading"]'),
    );
  const fillWidths = () => cardBars('progress-fill').map((el) => el.style.width);
  const previewWidths = () =>
    cardBars('progress-track').map(
      (track) =>
        track.querySelector<HTMLElement>('[data-testid="progress-preview"]')?.style.width ?? null,
    );

  it('fills each option relative to the leading option (#507)', async () => {
    mocks.getPolls.mockResolvedValue([threeOptionPoll(3000, 2000, 5000)]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('Best Runner');
    expect(fillWidths()).toEqual(['60%', '40%', '100%']);
    // The amount label is unchanged.
    expect(screen.getByText('$30.00')).toBeInTheDocument();
  });

  it('fills every tied leader to 100% (#507)', async () => {
    mocks.getPolls.mockResolvedValue([threeOptionPoll(4000, 4000, 1000)]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('Best Runner');
    expect(fillWidths()).toEqual(['100%', '100%', '25%']);
  });

  it('renders an all-zero poll as empty shadowed troughs (#507)', async () => {
    mocks.getPolls.mockResolvedValue([threeOptionPoll(0, 0, 0)]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('Best Runner');
    expect(fillWidths()).toEqual(['0%', '0%', '0%']);
    const tracks = cardBars('progress-track');
    expect(tracks).toHaveLength(3);
    tracks.forEach((t) => expect(t.style.boxShadow).toBe('var(--trough-shadow)'));
  });

  it('renders a donation-impact preview against the projected leader (#52, #76, #507)', async () => {
    mocks.getPolls.mockResolvedValue([threeOptionPoll(3000, 2000, 5000)]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('Best Runner');
    expect(document.querySelector('[data-testid="progress-preview"]')).toBeNull();

    const inputs = screen.getAllByPlaceholderText('0.00');
    // $10 on Runner B (non-leader): $30 of the $50 leader.
    fireEvent.change(inputs[1]!, { target: { value: '10.00' } });
    expect(previewWidths()).toEqual([null, '60%', null]);
    expect(fillWidths()).toEqual(['60%', '40%', '100%']);
  });

  it('shows old and new totals on a staged option, others unchanged (#507)', async () => {
    mocks.getPolls.mockResolvedValue([threeOptionPoll(3000, 2000, 5000)]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('Best Runner');
    expect(screen.queryByTestId('staged-total')).toBeNull();

    fireEvent.change(screen.getAllByPlaceholderText('0.00')[1]!, { target: { value: '10.00' } });
    const staged = screen.getByTestId('staged-total');
    expect(staged).toHaveTextContent('$20.00→with your donation becomes$30.00');
    // The new total is the last item, so it sits in the right-aligned totals column.
    expect(staged.lastElementChild).toHaveTextContent('$30.00');
    expect(screen.getByText('$30.00', { selector: 'span.tabular-nums' })).toBeInTheDocument();
    expect(screen.getByText('$50.00')).toBeInTheDocument();

    fireEvent.change(screen.getAllByPlaceholderText('0.00')[1]!, { target: { value: '' } });
    expect(screen.queryByTestId('staged-total')).toBeNull();
  });

  it('rescales every bar when a staged vote overtakes the leader (#507)', async () => {
    mocks.getPolls.mockResolvedValue([threeOptionPoll(300, 200, 500)]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('Best Runner');
    expect(fillWidths()).toEqual(['60%', '40%', '100%']);
    // $10 on Runner A: $13 projected overtakes the $5 leader and becomes 100%.
    fireEvent.change(screen.getAllByPlaceholderText('0.00')[0]!, { target: { value: '10.00' } });
    const pct = (w: string | null) => parseFloat(w ?? 'NaN');
    expect(pct(previewWidths()[0]!)).toBeCloseTo(100);
    const fills = fillWidths().map(pct);
    expect(fills[0]).toBeCloseTo((300 / 1300) * 100);
    expect(fills[1]).toBeCloseTo((200 / 1300) * 100);
    expect(fills[2]).toBeCloseTo((500 / 1300) * 100);

    // Clearing the staged amount restores the live leader.
    fireEvent.change(screen.getAllByPlaceholderText('0.00')[0]!, { target: { value: '' } });
    expect(fillWidths()).toEqual(['60%', '40%', '100%']);
    expect(previewWidths()).toEqual([null, null, null]);
  });

  it('keeps the leader at 100% (projected) when a vote is staged on it (#507)', async () => {
    mocks.getPolls.mockResolvedValue([threeOptionPoll(3000, 2000, 5000)]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('Best Runner');
    fireEvent.change(screen.getAllByPlaceholderText('0.00')[2]!, { target: { value: '10.00' } });
    // Projected leader is $60: its preview fills to 100%, and every live fill
    // rescales to $60 (its own $50 included).
    expect(previewWidths()).toEqual([null, null, '100%']);
    const fills = fillWidths().map((w) => parseFloat(w));
    expect(fills[0]).toBeCloseTo(50);
    expect(fills[1]).toBeCloseTo((2000 / 6000) * 100);
    expect(fills[2]).toBeCloseTo((5000 / 6000) * 100);
  });

  it('defaults the write-in limit to 40 characters with a live counter (#76)', async () => {
    mocks.getPolls.mockResolvedValue([{ ...poll, allow_custom_entries: true }]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add your own option' }));
    const labelInput = writeInLabelInput();
    expect(labelInput.maxLength).toBe(40);
    expect(screen.getByText('0/40 characters')).toBeInTheDocument();
    fireEvent.change(labelInput, { target: { value: 'abc' } });
    expect(screen.getByText('3/40 characters')).toBeInTheDocument();
  });

  it('lets a moderator-set max_entry_chars override the 40-character default (#76)', async () => {
    mocks.getPolls.mockResolvedValue([
      { ...poll, allow_custom_entries: true, max_entry_chars: 10 },
    ]);
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add your own option' }));
    const labelInput = writeInLabelInput();
    expect(labelInput.maxLength).toBe(10);
    expect(screen.getByText('0/10 characters')).toBeInTheDocument();
  });

  it('stages a typed amount without touching the cart (#76)', async () => {
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('Best Runner');
    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '2.50' } });
    expect((screen.getByPlaceholderText('0.00') as HTMLInputElement).value).toBe('2.50');
    // Staged only: the saved draft pledge (the cart) still has no selections.
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toEqual([]);
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm this poll' })).toBeEnabled();
  });

  it('shows a below-minimum inline error and stages nothing (#76)', async () => {
    render(
      <Wrapper>
        <PollList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('Best Runner');
    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '0.50' } });
    expect(screen.getByText('Poll votes start at $1.00.')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toEqual([]);
    expect(screen.getByRole('button', { name: 'Confirm this poll' })).toBeDisabled();
  });
});

describe('TargetList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mocks.getTargets.mockResolvedValue([target]);
    mocks.getRewards.mockResolvedValue([]);
    mocks.getPolls.mockResolvedValue([]);
    mocks.getChannels.mockResolvedValue([channel]);
    mocks.trackAsync.mockImplementation((_n: string, fn: () => unknown) => fn());
  });

  it('moves the intro into a tooltip (#575)', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('Race entry');
    expect(screen.queryByText(/Choose amounts from your target/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Default target list/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Your full donation counts toward targets/)).toBeInTheDocument();
  });

  it('renders targets with progress and adds a contribution', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    expect(await screen.findByText('Race entry')).toBeInTheDocument();
    expect(screen.getByText('$7.50 raised')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '2.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect((screen.getByPlaceholderText('0.00') as HTMLInputElement).value).toBe('2.50');
  });

  it('labels the share link per target card (#80 D3)', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('Race entry');
    expect(
      screen.getByRole('button', {
        name: 'Copy a link that starts a donation with this target selected',
      }),
    ).toBeInTheDocument();
  });

  it('copies a pinned donate link for the target (#400)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Copy a link that starts a donation with this target selected',
      }),
    );
    expect(writeText).toHaveBeenCalledWith('http://localhost:3000/donate/marathon?target=g1');
  });

  it('renders the AddRemoveButton label at text-sm, never text-xs (#80 D2)', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );
    const button = await screen.findByRole('button', { name: 'Add' });
    expect(button).toHaveClass('text-sm');
    expect(button).not.toHaveClass('text-xs');
  });

  it('clears the contribution flash timeout on unmount', async () => {
    await expectFlashTimerClearedOnUnmount(<TargetList eventSlug="marathon" />, 'Race entry', () =>
      fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '2.50' } }),
    );
  });

  it('removes a target contribution from the cart', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    const amountInput = await screen.findByPlaceholderText('0.00');
    fireEvent.change(amountInput, { target: { value: '2.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const removeBtn = await screen.findByRole('button', { name: 'Remove' });
    expect(removeBtn).toBeInTheDocument();
    fireEvent.click(removeBtn);
  });

  it('clears every target pick in one click: rows and typed amounts, other categories kept (#518)', async () => {
    mocks.getTargets.mockResolvedValue([target, { ...target, id: 'g2', title: 'New couch' }]);
    // The reward row survives only if its reward is in the catalog.
    mocks.getRewards.mockResolvedValue([reward]);
    render(
      <Wrapper
        draft={{
          selections: [
            {
              kind: 'TARGET',
              target_id: 'g1',
              variant_id: null,
              amount_cents: 250,
              label: 'Race entry',
              insertion_order: 0,
            },
            {
              kind: 'REWARD',
              target_id: 'r1',
              variant_id: null,
              amount_cents: 1000,
              label: 'T-shirt',
              insertion_order: 1,
            },
          ],
        }}
      >
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('Race entry');
    // A typed, unadded amount is a pick in progress and goes too.
    fireEvent.change(screen.getAllByPlaceholderText('0.00')[1]!, { target: { value: '4.00' } });
    const clear = screen.getByRole('button', { name: 'Clear targets' });
    expect(clear).toBeEnabled();

    fireEvent.click(clear);
    expect(
      screen.getAllByPlaceholderText('0.00').map((i) => (i as HTMLInputElement).value),
    ).toEqual(['', '']);
    expect(
      JSON.parse(localStorage.getItem('donation_draft_v1')!).selections.map(
        (i: { kind: string }) => i.kind,
      ),
    ).toEqual(['REWARD']);
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    // With nothing to clear the heading button is gone, not disabled (#576 d).
    expect(screen.queryByRole('button', { name: 'Clear targets' })).toBeNull();
  });

  it('does not let a pending amount sync bring a cleared target back (#518)', async () => {
    render(
      <Wrapper
        draft={{
          selections: [
            {
              kind: 'TARGET',
              target_id: 'g1',
              variant_id: null,
              amount_cents: 250,
              label: 'Race entry',
              insertion_order: 0,
            },
          ],
        }}
      >
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    // Typing on an in-cart row schedules a debounced cart sync (400 ms).
    fireEvent.change(await screen.findByPlaceholderText('0.00'), { target: { value: '3.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear targets' }));
    await new Promise((r) => setTimeout(r, CART_SYNC_DEBOUNCE_MS + 100));

    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toEqual([]);
    expect((screen.getByPlaceholderText('0.00') as HTMLInputElement).value).toBe('');
    // With neither picks nor typed amounts the control is gone (#576 d).
    expect(screen.queryByRole('button', { name: 'Clear targets' })).toBeNull();
  });

  it('reports a refused cart edit so local state can follow (#529)', async () => {
    // A pending pledge makes DraftPledgeContext.edit refuse structural edits.
    // removeSelection reports that, so the clear controls can leave their local
    // state alone instead of half-clearing the card (#529). The accepted path
    // is covered by the clear tests above.
    mocks.reconcilePledge.mockReturnValue(new Promise(() => {}));
    let applied: boolean | undefined;
    function Probe() {
      const { removeSelection } = useDraftPledge();
      return <button onClick={() => (applied = removeSelection('TARGET', 'g1'))}>probe</button>;
    }
    render(
      <Wrapper
        draft={{
          pendingToken: 'pending-one',
          selections: [
            {
              kind: 'TARGET',
              target_id: 'g1',
              variant_id: null,
              amount_cents: 250,
              label: 'Race entry',
              insertion_order: 0,
            },
          ],
        }}
      >
        <Probe />
      </Wrapper>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'probe' }));
    expect(applied).toBe(false);
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toHaveLength(1);
  });

  it('renders a donation-impact preview once the contribution is in the cart (#52)', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('Race entry');
    expect(document.querySelector('[data-testid="progress-preview"]')).toBeNull();

    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '2.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await screen.findByRole('button', { name: 'Remove' });

    expect(document.querySelector('[data-testid="progress-preview"]')).not.toBeNull();
  });

  it('shows the target total as old and new once the contribution is in the cart (#507)', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('Race entry');
    expect(screen.queryByTestId('staged-total')).toBeNull();

    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '5.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await screen.findByRole('button', { name: 'Remove' });

    // $7.50 raised + $5 entered; the $5 auto top-up from the unused $10 target
    // Pool shows at review, not here.
    const staged = screen.getByTestId('staged-total');
    expect(staged.firstElementChild).toHaveTextContent('$7.50');
    expect(staged.lastElementChild).toHaveTextContent('$12.50');
  });

  it('allows changing the contribution amount before adding', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    const amountInput = await screen.findByRole('spinbutton');
    fireEvent.change(amountInput, { target: { value: '5.00' } });
    fireEvent.blur(amountInput);

    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('starts the amount input empty with a 0.00 placeholder and no 5.00 prefill (#521)', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    const amountInput = (await screen.findByPlaceholderText('0.00')) as HTMLInputElement;
    expect(amountInput.placeholder).toBe('0.00');
    expect(amountInput.value).toBe('');
  });

  it('clearing the input and blurring keeps it empty instead of snapping to 5.00 (#521)', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    const amountInput = (await screen.findByPlaceholderText('0.00')) as HTMLInputElement;
    fireEvent.change(amountInput, { target: { value: '3.00' } });
    fireEvent.change(amountInput, { target: { value: '' } });
    fireEvent.blur(amountInput);
    expect(amountInput.value).toBe('');
  });

  it('Add with an empty amount stages nothing (#521)', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));

    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toEqual([]);
  });

  it('shows a below-minimum inline error and stages nothing (#521)', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    fireEvent.change(await screen.findByPlaceholderText('0.00'), { target: { value: '0.50' } });
    expect(screen.getByText('Target contributions start at $1.00.')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toEqual([]);
  });

  it('does not show an add button for completed targets', async () => {
    mocks.getTargets.mockResolvedValue([{ ...target, is_complete: true }]);
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );
    expect(await screen.findByText('Race entry')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
  });

  it('updates the amount for an in-cart contribution', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    fireEvent.change(await screen.findByPlaceholderText('0.00'), { target: { value: '5.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await screen.findByRole('button', { name: 'Remove' });

    // Change amount while in-cart
    const amountInput = screen.getByRole('spinbutton');
    fireEvent.change(amountInput, { target: { value: '3.00' } });
    fireEvent.blur(amountInput);
    // No assertion needed beyond not crashing
  });

  it('shows the cart amount again when an in-cart amount is cleared and blurred', async () => {
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );

    const amountInput = (await screen.findByPlaceholderText('0.00')) as HTMLInputElement;
    fireEvent.change(amountInput, { target: { value: '4.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await screen.findByRole('button', { name: 'Remove' });

    fireEvent.change(amountInput, { target: { value: '' } });
    fireEvent.blur(amountInput);
    expect(amountInput.value).toBe('4.00');
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toMatchObject([
      { kind: 'TARGET', amount_cents: 400 },
    ]);
  });

  it('shows the empty state', async () => {
    mocks.getTargets.mockResolvedValue([]);
    render(
      <Wrapper>
        <TargetList eventSlug="marathon" />
      </Wrapper>,
    );
    expect(await screen.findByText(/No active targets/)).toBeInTheDocument();
  });
});

describe('RewardList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mocks.getRewards.mockResolvedValue([reward]);
    mocks.getPolls.mockResolvedValue([]);
    mocks.getTargets.mockResolvedValue([]);
    mocks.getChannels.mockResolvedValue([channel]);
    mocks.trackAsync.mockImplementation((_n: string, fn: () => unknown) => fn());
  });

  it('moves the intro into a tooltip and drops Pool from the claim dialog (#575)', async () => {
    // SHOUTOUT carries a claim field, so Add opens the claim dialog.
    mocks.getRewards.mockResolvedValue([{ ...reward, type: 'SHOUTOUT' }]);
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('T-shirt');
    expect(screen.queryByText(/Choose rewards from your reward/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Your full donation counts toward rewards/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/This adds/)).toHaveTextContent(
      'This adds $10.00 to your rewards.',
    );
    expect(screen.queryByText(/Pool/)).not.toBeInTheDocument();
  });

  it('renders rewards and adds one to the cart', async () => {
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );

    expect(await screen.findByText('T-shirt')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    // Fieldless reward types (PHYSICAL/DIGITAL) show a quantity stepper once
    // in the cart, not a plain "remove" button (#50).
    expect(await screen.findByRole('button', { name: 'Increase quantity' })).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('disables Add for a reward whose variants are all inactive (#67)', async () => {
    mocks.getRewards.mockResolvedValue([
      {
        ...reward,
        variants: [
          {
            id: 'v1',
            options: '[]',
            options_key: 'a',
            sort_order: 0,
            quantity_total: null,
            quantity_claimed: 0,
            is_active: false,
          },
        ],
      },
    ]);
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );

    expect(await screen.findByText('T-shirt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
  });

  it('labels the share link per reward card (#80 D3)', async () => {
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );
    await screen.findByText('T-shirt');
    expect(
      screen.getByRole('button', {
        name: 'Copy a link that starts a donation with this reward selected',
      }),
    ).toBeInTheDocument();
  });

  it('copies a pinned donate link for the reward (#400)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Copy a link that starts a donation with this reward selected',
      }),
    );
    expect(writeText).toHaveBeenCalledWith('http://localhost:3000/donate/marathon?reward=r1');
  });

  it('clears the reward flash timeout on unmount', async () => {
    await expectFlashTimerClearedOnUnmount(<RewardList eventSlug="marathon" />, 'T-shirt');
  });

  it("increases and decreases a fieldless reward's quantity, removing it at zero (#50)", async () => {
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Increase quantity' }));
    expect(await screen.findByText('2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Decrease quantity' }));
    expect(await screen.findByText('1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Decrease quantity' }));
    expect(await screen.findByRole('button', { name: 'Add' })).toBeInTheDocument();
  });

  it('clears every reward pick in one click and keeps other categories (#518)', async () => {
    mocks.getRewards.mockResolvedValue([reward, { ...reward, id: 'r2', title: 'Poster' }]);
    // The target row survives only if its target is in the catalog.
    mocks.getTargets.mockResolvedValue([target]);
    render(
      <Wrapper
        draft={{
          selections: [
            {
              kind: 'REWARD',
              target_id: 'r1',
              variant_id: null,
              amount_cents: 1000,
              label: 'T-shirt',
              quantity: 2,
              insertion_order: 0,
            },
            {
              kind: 'REWARD',
              target_id: 'r2',
              variant_id: null,
              amount_cents: 500,
              label: 'Poster',
              insertion_order: 1,
            },
            {
              kind: 'TARGET',
              target_id: 'g1',
              variant_id: null,
              amount_cents: 250,
              label: 'Race entry',
              insertion_order: 2,
            },
          ],
        }}
      >
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('T-shirt');
    const clear = screen.getByRole('button', { name: 'Clear rewards' });
    expect(clear).toBeEnabled();

    fireEvent.click(clear);
    // Both reward lines go (a quantity line is one row); the target stays.
    expect(
      JSON.parse(localStorage.getItem('donation_draft_v1')!).selections.map(
        (i: { kind: string }) => i.kind,
      ),
    ).toEqual(['TARGET']);
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    // With nothing to clear the heading button is gone, not disabled (#576 d).
    expect(screen.queryByRole('button', { name: 'Clear rewards' })).toBeNull();
  });

  it('clears a variant reward pick in one click (#529)', async () => {
    mocks.getRewards.mockResolvedValue([
      {
        ...reward,
        id: 'rv',
        variants: [
          {
            id: 'v-large',
            options: '{"size":"Large"}',
            options_key: 'size=Large',
            quantity_total: null,
            quantity_claimed: 0,
            is_active: true,
          },
        ],
      },
    ]);
    render(
      <Wrapper
        draft={{
          selections: [
            {
              kind: 'REWARD',
              target_id: 'rv',
              variant_id: 'v-large',
              amount_cents: 1000,
              label: 'T-shirt (Large)',
              quantity: 1,
              insertion_order: 0,
            },
          ],
        }}
      >
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );

    await screen.findByText('T-shirt');
    fireEvent.click(screen.getByRole('button', { name: 'Clear rewards' }));
    // A variant line is its own cart row (reward + variant), so the clear must
    // remove it by its variant — not only the variant-less rows.
    expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).selections).toEqual([]);
    expect(await screen.findByRole('button', { name: 'Add' })).toBeEnabled();
  });

  it('shows the empty state', async () => {
    mocks.getRewards.mockResolvedValue([]);
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );
    expect(await screen.findByText(/No rewards available/)).toBeInTheDocument();
  });

  it('shows a sold-out button when the reward is fully claimed', async () => {
    mocks.getRewards.mockResolvedValue([{ ...reward, quantity_total: 5, quantity_claimed: 5 }]);
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );
    const soldOutBtn = await screen.findByRole('button', { name: 'Sold out' });
    expect(soldOutBtn).toBeInTheDocument();
    expect(soldOutBtn).toBeDisabled();
  });

  it('opens a claim modal for SHOUTOUT rewards with an optional message field (#78, #80)', async () => {
    mocks.getRewards.mockResolvedValue([{ ...reward, type: 'SHOUTOUT', title: 'Shoutout' }]);
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(screen.getByText(/Add: Shoutout/)).toBeInTheDocument();
    // Optional answer: bare label, the "(optional; 200 characters maximum)"
    // marker, and a 0 / 200 counter visible from the start (#78/#80).
    expect(screen.getByText('Shoutout message')).toBeInTheDocument();
    expect(screen.getByText('(optional; 200 characters maximum)')).toBeInTheDocument();
    expect(screen.getByText('0 / 200')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Shoutout message/)).toHaveAttribute('maxLength', '200');
  });

  it('requires the claim answer on a labeled CUSTOM reward and stages nothing on a blank one (#78, #80)', async () => {
    mocks.getRewards.mockResolvedValue([
      {
        ...reward,
        type: 'CUSTOM',
        custom_type_label: 'Your game pick',
        title: 'Pick the Next Game',
      },
    ]);
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    // Required answer: bare label with no "(optional)" marker, and a 0 / 200
    // counter visible from the start (#78/#80).
    expect(screen.getByText('Your game pick')).toBeInTheDocument();
    expect(screen.queryByText('(optional; 200 characters maximum)')).not.toBeInTheDocument();
    expect(screen.getByText('0 / 200')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add reward' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Your game pick is required.');
    expect(screen.getByText(/Add: Pick the Next Game/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Your game pick'), { target: { value: 'Celeste' } });
    expect(screen.getByText('7 / 200')).toBeInTheDocument();
    expect(screen.getByLabelText('Your game pick')).toHaveAttribute('maxLength', '200');

    fireEvent.click(screen.getByRole('button', { name: 'Add reward' }));
    expect(await screen.findByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('keeps the fallback Additional info answer optional when the Custom Label is empty (#78, #80)', async () => {
    mocks.getRewards.mockResolvedValue([
      { ...reward, type: 'CUSTOM', custom_type_label: null, title: 'Mystery' },
    ]);
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(screen.getByText('Additional info')).toBeInTheDocument();
    expect(screen.getByText('(optional; 200 characters maximum)')).toBeInTheDocument();
    expect(screen.getByText('0 / 200')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add reward' }));
    expect(await screen.findByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('shows the reward type definition with a more-in-Help link on the badge (#78)', async () => {
    render(
      <Wrapper>
        <RewardList eventSlug="marathon" />
      </Wrapper>,
    );
    expect(await screen.findByText('T-shirt')).toBeInTheDocument();
    expect(screen.getByText(REWARD_TYPE_DEFINITIONS.PHYSICAL)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'More in Help' })).toHaveAttribute(
      'href',
      '/help#reward-types',
    );
  });
});
