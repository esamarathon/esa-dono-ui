import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';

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
import PollList from '../../src/components/incentives/PollList';
import TargetList from '../../src/components/incentives/TargetList';
import RewardList from '../../src/components/incentives/RewardList';
import PollDialog from '../../src/components/incentives/PollDialog';
import TargetDialog from '../../src/components/incentives/TargetDialog';
import RewardDialog from '../../src/components/incentives/RewardDialog';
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

/** The three lists with the dialog of the row that was pressed, as on the page. */
function Page() {
  const { rewards, polls, targets } = useDraftPledge();
  const [open, setOpen] = useState<string | null>(null);
  const rest = { eventSlug: 'marathon', onClose: () => setOpen(null) };
  const reward = rewards.find((r) => r.id === open);
  const poll = polls.find((p) => p.id === open);
  const target = targets.find((g) => g.id === open);
  return (
    <>
      <RewardList onOpen={setOpen} />
      <PollList onOpen={setOpen} />
      <TargetList onOpen={setOpen} />
      {reward && <RewardDialog reward={reward} {...rest} />}
      {poll && <PollDialog poll={poll} {...rest} />}
      {target && <TargetDialog target={target} {...rest} />}
    </>
  );
}
const show = (draft?: Record<string, unknown>) =>
  render(
    <Wrapper draft={draft}>
      <Page />
    </Wrapper>,
  );
const row = async (title: string) =>
  (await screen.findByRole('button', { name: title })).closest<HTMLElement>(
    '[data-testid="incentive-row"]',
  )!;
/** Opens a row and returns its dialog. */
async function openRow(title: string) {
  fireEvent.click(await screen.findByRole('button', { name: title }));
  return screen.getByRole('dialog', { name: title });
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const selections = () => JSON.parse(localStorage.getItem('donation_draft_v1')!).selections;
const vote = (id: string, amount_cents: number, label: string, insertion_order = 0) => ({
  kind: 'POLL_VOTE',
  target_id: id,
  poll_id: 'p1',
  variant_id: null,
  amount_cents,
  label,
  insertion_order,
});
const targetPick = (amount_cents: number, id = 'g1') => ({
  kind: 'TARGET',
  target_id: id,
  variant_id: null,
  amount_cents,
  label: id,
  insertion_order: 5,
});
const rewardPick = (id = 'r1', more: Record<string, unknown> = {}) => ({
  kind: 'REWARD',
  target_id: id,
  variant_id: null,
  amount_cents: 1000,
  label: 'T-shirt',
  insertion_order: 9,
  ...more,
});
const large = {
  id: 'v-large',
  options: '{"size":"Large"}',
  options_key: 'size=Large',
  quantity_total: null,
  quantity_claimed: 0,
  is_active: true,
};
const small = {
  ...large,
  id: 'v-small',
  options: '{"size":"Small"}',
  options_key: 'size=Small',
};

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  mocks.getPolls.mockResolvedValue([]);
  mocks.getRewards.mockResolvedValue([]);
  mocks.getTargets.mockResolvedValue([]);
  mocks.getChannels.mockResolvedValue([channel]);
  mocks.trackAsync.mockImplementation((_n: string, fn: () => unknown) => fn());
});

describe('the lists', () => {
  it('say so when they are empty', async () => {
    show();
    expect(await screen.findByText('No rewards available.')).toBeInTheDocument();
    expect(screen.getByText('No active polls.')).toBeInTheDocument();
    expect(screen.getByText('No active targets.')).toBeInTheDocument();
  });

  it('explain each category in a tooltip (#575)', async () => {
    show();
    await screen.findByText('No active polls.');
    for (const category of ['rewards', 'polls', 'targets'])
      expect(
        screen.getByLabelText(new RegExp(`^Your full donation counts toward ${category}`)),
      ).toBeInTheDocument();
  });

  it('show every incentive as a closed row: no amount field, description or share link', async () => {
    mocks.getRewards.mockResolvedValue([{ ...reward, description: 'About the shirt' }]);
    mocks.getPolls.mockResolvedValue([{ ...poll, description: 'About the poll' }]);
    mocks.getTargets.mockResolvedValue([{ ...target, description: 'About the target' }]);
    show();
    await row('T-shirt');
    expect(screen.getAllByTestId('incentive-row')).toHaveLength(3);
    expect(screen.queryByPlaceholderText('0.00')).toBeNull();
    expect(screen.queryByText(/^About/)).toBeNull();
    expect(screen.queryByRole('button', { name: /copy/i })).toBeNull();
  });
});

describe('the dialog', () => {
  beforeEach(() => mocks.getTargets.mockResolvedValue([target]));

  it.each([
    ['Done', () => fireEvent.click(button('Done'))],
    ['Close', () => fireEvent.click(button('Close'))],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['the backdrop', () => fireEvent.click(screen.getByRole('dialog').parentElement!)],
  ])('keeps the typed amount when it is closed with %s', async (_name, close) => {
    show();
    await openRow('Race entry');
    type(screen.getByLabelText('Amount for Race entry'), '3');
    close();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(selections()).toMatchObject([{ target_id: 'g1', amount_cents: 300 }]);
  });

  it('takes the focus, keeps Tab inside and gives the focus back to the row', async () => {
    show();
    const title = await screen.findByRole('button', { name: 'Race entry' });
    title.focus();
    const dialog = await openRow('Race entry');
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(button('Done')).toHaveFocus();
    fireEvent.keyDown(button('Done'), { key: 'Tab' });
    expect(button('Copy a link that starts a donation with this target selected')).toHaveFocus();
    fireEvent.click(button('Done'));
    expect(title).toHaveFocus();
  });

  it('shows what is left of the category budget, in red once it is over', async () => {
    show();
    await openRow('Race entry');
    const budget = screen.getByTestId('dialog-budget');
    expect(budget).toHaveTextContent('Targets: $10.00 of $10.00 left');
    type(screen.getByLabelText('Amount for Race entry'), '4');
    expect(budget).toHaveTextContent('Targets: $6.00 of $10.00 left');
    type(screen.getByLabelText('Amount for Race entry'), '15');
    expect(budget).toHaveTextContent('Targets: $5.00 over your $10.00');
    expect(budget.querySelector('p')!.style.color).toBe('var(--danger-text)');
    expect(within(budget).getByTestId('progress-fill').style.background).toBe('var(--danger-text)');
  });
});

describe('polls', () => {
  const abc = (a: number, b: number, c: number) => ({
    ...poll,
    options: [
      { id: 'o1', label: 'Runner A', votes_cents: a, status: 'ACTIVE' },
      { id: 'o2', label: 'Runner B', votes_cents: b, status: 'ACTIVE' },
      { id: 'o3', label: 'Runner C', votes_cents: c, status: 'ACTIVE' },
    ],
  });
  beforeEach(() => mocks.getPolls.mockResolvedValue([abc(3000, 2000, 5000)]));

  const shown = (el: HTMLElement) =>
    within(el)
      .getAllByRole('listitem')
      .map((o) => o.textContent);
  const custom = {
    ...vote('p1', 500, 'ZELDA', 1),
    kind: 'POLL_CUSTOM',
    data: { label: 'ZELDA' },
  };

  it('the row shows the three options with the most votes, and no quick add', async () => {
    const four = abc(3000, 2000, 5000);
    four.options.push(
      { id: 'o4', label: 'Runner D', votes_cents: 4000, status: 'ACTIVE' },
      { id: 'o5', label: 'Refused', votes_cents: 9000, status: 'REJECTED' },
    );
    mocks.getPolls.mockResolvedValue([
      four,
      { ...abc(0, 0, 0), id: 'p2', title: 'Quiet poll' },
      { ...poll, id: 'p3', title: 'Closed poll', is_active: false },
    ]);
    show();
    const el = await row('Best Runner');
    expect(shown(el)).toEqual([
      'Runner C$50.00 so far',
      'Runner D$40.00 so far',
      'Runner A$30.00 so far',
    ]);
    expect(el).toHaveTextContent('+1 more');
    expect(
      within(el)
        .getAllByTestId('progress-fill')
        .map((f) => f.style.width),
    ).toEqual(['100%', '80%', '60%']);
    expect(within(el).getAllByRole('button')).toHaveLength(1);
    // Without votes: the poll's own order and empty bars.
    expect(shown(await row('Quiet poll'))[0]).toBe('Runner A$0.00 so far');
    expect(await row('Quiet poll')).not.toHaveTextContent('+');
    expect(await row('Closed poll')).toHaveTextContent('Closed');
  });

  it.each([
    [
      'a vote, in its place',
      [vote('o1', 9000, 'Runner A')],
      ['Runner C', '✓ You:Runner A$90.00', 'Runner B'],
    ],
    [
      'several votes',
      [vote('o1', 500, 'Runner A'), vote('o2', 300, 'Runner B', 1)],
      ['Runner C', '✓ You:Runner A$5.00', '✓ You:Runner B$3.00'],
    ],
    // Not among the three: it takes the last one's place.
    ['the donor’s own option', [custom], ['Runner C', 'Runner A', '✓ You:“ZELDA”$5.00']],
  ])('the row shows %s', async (_name, picks, options) => {
    mocks.getPolls.mockResolvedValue([{ ...abc(3000, 2000, 5000), allow_custom_entries: true }]);
    show({ selections: picks });
    const el = await row('Best Runner');
    expect(el).toHaveTextContent('add your own');
    expect(shown(el).map((t) => t!.replace(/\$[\d.]+ so far$/, ''))).toEqual(options);
    expect(el.style.borderColor).toBe('var(--accent)');
  });

  it('the row’s bars include the donor’s money, also on their own option', async () => {
    const widths = (el: HTMLElement, id: string) =>
      within(el)
        .getAllByTestId(id)
        .map((f) => parseFloat(f.style.width));
    mocks.getPolls.mockResolvedValue([
      { ...abc(3000, 2000, 5000), allow_custom_entries: true, auto_approve: false },
    ]);
    show({ selections: [vote('o1', 7000, 'Runner A'), custom] });
    // Runner A leads with $100: C is at half, and the own option at 5%.
    const el = await row('Best Runner');
    expect(widths(el, 'progress-fill')).toEqual([50, 30, 0]);
    expect(widths(el, 'progress-preview')).toEqual([70, 5]);
  });

  it('the row shows every pick: more than three share the last bar', async () => {
    const four = abc(3000, 2000, 5000);
    four.options.push({ id: 'o4', label: 'Runner D', votes_cents: 0, status: 'ACTIVE' });
    mocks.getPolls.mockResolvedValue([{ ...four, allow_custom_entries: true }]);
    show({
      selections: [
        vote('o1', 100, 'Runner A'),
        vote('o2', 200, 'Runner B', 1),
        vote('o4', 300, 'Runner D', 2),
        custom,
      ],
    });
    const el = await row('Best Runner');
    expect(shown(el)).toEqual([
      '✓ You:Runner A$1.00$30.00 so far',
      '✓ You:Runner B$2.00$20.00 so far',
      '✓ You:2 more$8.00',
    ]);
    expect(el).toHaveTextContent('+1 more');
  });

  it('saves votes as they are typed: add, change and clear', async () => {
    show({ selections: [vote('o1', 200, 'Runner A')] });
    await openRow('Best Runner');
    const a = screen.getByLabelText('Amount for Runner A');
    expect(a).toHaveValue('2.00');
    type(a, '4');
    type(screen.getByLabelText('Amount for Runner B'), '1.50');
    expect(selections()).toMatchObject([
      { target_id: 'o1', amount_cents: 400 },
      { target_id: 'o2', amount_cents: 150 },
    ]);
    // Typing is never reformatted; leaving the field is.
    expect(a).toHaveValue('4');
    fireEvent.blur(a);
    expect(a).toHaveValue('4.00');
    type(a, '');
    expect(selections()).toMatchObject([{ target_id: 'o2' }]);
    expect(screen.queryByText(/unsaved|confirm/i)).toBeNull();
  });

  it('shows an error under the minimum, and keeps no other amount behind it', async () => {
    show({ selections: [vote('o1', 200, 'Runner A')] });
    await openRow('Best Runner');
    const a = screen.getByLabelText('Amount for Runner A');
    type(a, '0.50');
    fireEvent.blur(a);
    expect(screen.getByRole('alert')).toHaveTextContent('Poll votes start at $1.00.');
    expect(a).toHaveValue('0.50');
    expect(selections()).toEqual([]);
  });

  it('removes every vote of the poll at once, typed text included', async () => {
    mocks.getPolls.mockResolvedValue([{ ...abc(1, 2, 3), allow_custom_entries: true }]);
    mocks.getTargets.mockResolvedValue([target]);
    show({
      selections: [
        vote('o1', 200, 'Runner A'),
        { ...vote('p1', 300, 'ZELDA', 1), kind: 'POLL_CUSTOM', data: { label: 'ZELDA' } },
        targetPick(200),
      ],
    });
    await openRow('Best Runner');
    type(screen.getByLabelText('Amount for Runner B'), '0.5');
    fireEvent.click(button('Remove my votes'));
    expect(selections()).toMatchObject([{ kind: 'TARGET' }]);
    for (const input of screen.getAllByPlaceholderText('0.00')) expect(input).toHaveValue('');
    expect(screen.getByLabelText('Your own option')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Remove my votes' })).toBeNull();
  });

  it('saves the donor’s own option once it has a name and an amount', async () => {
    mocks.getPolls.mockResolvedValue([
      { ...poll, allow_custom_entries: true, auto_approve: false },
    ]);
    show();
    await openRow('Best Runner');
    const name = screen.getByLabelText('Your own option');
    const amount = screen.getByLabelText('Amount for your own option');
    expect(name).toHaveAttribute('maxLength', '40');
    expect(screen.getByText('0/40')).toBeInTheDocument();
    expect(
      screen.getByText(/moderator reviews .* If yours is rejected, the amount becomes credit/),
    ).toBeInTheDocument();
    type(name, 'ZELDA');
    expect(screen.getByText('5/40')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Add an amount of $1.00 or more');
    expect(selections()).toEqual([]);
    type(amount, '2');
    fireEvent.blur(amount);
    expect(screen.queryByRole('status')).toBeNull();
    expect(selections()).toMatchObject([
      { kind: 'POLL_CUSTOM', target_id: 'p1', amount_cents: 200, data: { label: 'ZELDA' } },
    ]);
    type(name, 'LINK');
    expect(selections()).toMatchObject([{ label: 'LINK', data: { label: 'LINK' } }]);
    expect(selections()).toHaveLength(1);
    // Without a name it is no option: the amount stays on screen, not in the donation.
    type(name, ' ');
    expect(screen.getByRole('status')).toHaveTextContent('Name your option');
    expect(amount).toHaveValue('2.00');
    expect(selections()).toEqual([]);
  });

  it('opens a saved own option for editing, with the moderator’s length limit (#44, #76)', async () => {
    mocks.getPolls.mockResolvedValue([
      { ...poll, allow_custom_entries: true, max_entry_chars: 10 },
    ]);
    show({
      selections: [{ ...vote('p1', 200, 'ZELDA'), kind: 'POLL_CUSTOM', data: { label: 'ZELDA' } }],
    });
    await openRow('Best Runner');
    expect(screen.getByLabelText('Your own option')).toHaveValue('ZELDA');
    expect(screen.getByLabelText('Your own option')).toHaveAttribute('maxLength', '10');
    expect(screen.getByLabelText('Amount for your own option')).toHaveValue('2.00');
  });

  it('shows a closed poll and a rejected option read-only', async () => {
    mocks.getPolls.mockResolvedValue([{ ...poll, is_active: false, allow_custom_entries: true }]);
    show();
    await openRow('Best Runner');
    expect(screen.getByLabelText('Amount for Runner A')).toBeDisabled();
    expect(screen.queryByLabelText('Your own option')).toBeNull();
  });

  it('names an option picture after its option (#220)', async () => {
    mocks.getPolls.mockResolvedValue([
      { ...poll, options: [{ ...poll.options[0]!, image_url: '/a.webp' }] },
    ]);
    show();
    await openRow('Best Runner');
    expect(screen.getByAltText('Runner A')).toHaveAttribute('src', '/a.webp');
  });

  const bars = (testid: string) =>
    within(within(screen.getByRole('dialog')).getByRole('list'))
      .getAllByTestId('progress-track')
      .map(
        (t) =>
          parseFloat(
            t.querySelector<HTMLElement>(`[data-testid="${testid}"]`)?.style.width ?? 'NaN',
          ) || 0,
      );

  it('fills each option relative to the projected leader (#507)', async () => {
    show();
    await openRow('Best Runner');
    expect(bars('progress-fill')).toEqual([60, 40, 100]);
    expect(screen.queryByTestId('staged-total')).toBeNull();
    // $10 on Runner B: $30 of the $50 leader.
    type(screen.getByLabelText('Amount for Runner B'), '10');
    expect(bars('progress-preview')).toEqual([0, 60, 0]);
    expect(screen.getByTestId('staged-total')).toHaveTextContent(
      '$20.00→with your donation becomes$30.00',
    );
    // $40 overtakes it: the new leader is 100% and the other bars shrink.
    type(screen.getByLabelText('Amount for Runner B'), '80');
    expect(bars('progress-preview')).toEqual([0, 100, 0]);
    expect(bars('progress-fill')).toEqual([30, 20, 50]);
  });

  it.each([true, false])(
    'the own option can lead: the other bars shrink, in the row and the dialog (auto-approved: %s)',
    async (auto) => {
      mocks.getPolls.mockResolvedValue([
        { ...abc(100, 600, 0), allow_custom_entries: true, auto_approve: auto },
      ]);
      show({
        selections: [
          vote('o1', 200, 'Runner A'),
          { ...vote('p1', 800, 'ZELDA', 1), kind: 'POLL_CUSTOM', data: { label: 'ZELDA' } },
        ],
      });
      // ZELDA leads with $8: A has $1 + $2, B $6.
      const inRow = within(await row('Best Runner'))
        .getAllByTestId('progress-fill')
        .map((f) => f.style.width);
      expect(inRow).toEqual(['75%', '12.5%', '0%']);
      await openRow('Best Runner');
      expect(bars('progress-fill')).toEqual([12.5, 75, 0]);
      expect(bars('progress-preview')[0]).toBe(37.5);
    },
  );

  describe('live votes in a row', () => {
    const animate = vi.fn();
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      animate.mockClear();
      Object.defineProperty(Element.prototype, 'animate', { value: animate, configurable: true });
      // jsdom has no layout: 40px per option.
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return this.dataset.shuffle ? [...this.parentElement!.children].indexOf(this) * 40 : 0;
      });
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
      Reflect.deleteProperty(Element.prototype, 'animate');
      Reflect.deleteProperty(window, 'matchMedia');
    });
    const refresh = async (fresh: unknown) => {
      mocks.getPolls.mockResolvedValue([fresh]);
      await act(() => vi.advanceTimersByTimeAsync(15_000));
    };
    const moves = () =>
      animate.mock.calls.flatMap(([frames], i) =>
        frames[0].transform
          ? [[(animate.mock.contexts[i] as HTMLElement).dataset.shuffle, frames[0].transform]]
          : [],
      );

    it('shows the coin on the option that gained, and moves nothing in the same order', async () => {
      show();
      const el = await row('Best Runner');
      await refresh(abc(4000, 2000, 5000));
      expect(within(el).getByTestId('progress-animation')).toHaveTextContent('+$10');
      expect(animate).not.toHaveBeenCalled();
    });

    it('lets the options glide to their new places', async () => {
      show();
      const el = await row('Best Runner');
      await refresh(abc(9000, 2000, 5000));
      expect(shown(el)[0]).toContain('Runner A$90.00 so far');
      expect(moves()).toEqual([
        ['o1', 'translateY(40px)'],
        ['o3', 'translateY(-40px)'],
      ]);
    });

    it('changes the order in place under prefers-reduced-motion', async () => {
      window.matchMedia = ((query: string) => ({
        matches: query.includes('reduced-motion'),
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as unknown as typeof window.matchMedia;
      show();
      const el = await row('Best Runner');
      await refresh(abc(9000, 2000, 5000));
      expect(shown(el)[0]).toContain('Runner A$90.00 so far');
      expect(animate).not.toHaveBeenCalled();
    });
  });

  it('copies a pinned donate link (#400)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    show();
    await openRow('Best Runner');
    fireEvent.click(button('Copy a link to this poll'));
    expect(writeText).toHaveBeenCalledWith('http://localhost:3000/donate/marathon?poll=p1');
    expect(await screen.findByText('Copied!')).toBeInTheDocument();
    // Only the title names the dialog, not the icon beside it.
    expect(screen.getByRole('dialog', { name: 'Best Runner' })).toBeInTheDocument();
  });

  it('saves an amount typed during a catalog refresh when the refresh ends (#403)', async () => {
    const { unmount } = show();
    await openRow('Best Runner');
    let finish!: (polls: unknown[]) => void;
    mocks.getPolls.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    // An edit in another tab starts a refresh that holds edits back.
    const other = {
      ...JSON.parse(localStorage.getItem('donation_draft_v1')!),
      updatedAt: Date.now() + 1000,
    };
    localStorage.setItem('donation_draft_v1', JSON.stringify(other));
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'donation_draft_v1', storageArea: localStorage }),
      );
    });
    type(screen.getByLabelText('Amount for Runner A'), '3');
    expect(selections()).toEqual([]);
    await act(async () => finish([abc(3000, 2000, 5000)]));
    await waitFor(() => expect(selections()).toMatchObject([{ amount_cents: 300 }]));
    unmount();
  });
});

describe('targets', () => {
  beforeEach(() => mocks.getTargets.mockResolvedValue([target]));

  it('Add puts in all that is left, or what the target still needs', async () => {
    mocks.getTargets.mockResolvedValue([
      target,
      { ...target, id: 'g2', title: 'Nearly there', current_cents: 1600 },
      { ...target, id: 'g3', title: 'Cents short', current_cents: 1960 },
    ]);
    show({ selections: [targetPick(300, 'g9')] });
    expect(await row('Race entry')).toHaveTextContent('$7.50 of $20.00');
    // $10 with nothing in the catalog picked yet.
    await waitFor(() => expect(button('Add $10.00 to Race entry')).toHaveTextContent('Add $10.00'));
    expect(button('Add $4.00 to Nearly there')).toBeEnabled();
    // Never under the minimum contribution.
    expect(button('Add $1.00 to Cents short')).toBeEnabled();
    fireEvent.click(button('Add $4.00 to Nearly there'));
    expect(selections()).toMatchObject([{ target_id: 'g2', amount_cents: 400 }]);
    expect(await row('Nearly there')).toHaveTextContent('You:$4.00');
    expect(button('Add $6.00 to Race entry')).toBeEnabled();
  });

  it('turns Add off and says so once the budget is used', async () => {
    mocks.getTargets.mockResolvedValue([target, { ...target, id: 'g2', title: 'New couch' }]);
    show();
    await row('Race entry');
    fireEvent.click(button('Add $10.00 to Race entry'));
    expect(button('Add to New couch')).toBeDisabled();
    expect(screen.getByText('Budget used · $10.00')).toBeInTheDocument();
    fireEvent.click(button('Remove Race entry'));
    expect(selections()).toEqual([]);
    expect(button('Add $10.00 to New couch')).toBeEnabled();
  });

  it('offers nothing on a complete or closed target', async () => {
    mocks.getTargets.mockResolvedValue([
      { ...target, is_complete: true },
      { ...target, id: 'g2', title: 'Old target', is_active: false },
    ]);
    show();
    expect(await row('Race entry')).toHaveTextContent('Complete');
    expect(await row('Old target')).toHaveTextContent('Closed');
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
    await openRow('Race entry');
    expect(screen.queryByPlaceholderText('0.00')).toBeNull();
  });

  it('takes a custom amount in the dialog, and shows what it adds (#52, #507)', async () => {
    show();
    const dialog = await openRow('Race entry');
    expect(dialog).toHaveTextContent('$7.50 raised');
    const amount = screen.getByLabelText('Amount for Race entry');
    // Empty to start with, never prefilled (#521).
    expect(amount).toHaveValue('');
    type(amount, '0.5');
    expect(screen.getByRole('alert')).toHaveTextContent('Target contributions start at $1.00.');
    expect(selections()).toEqual([]);
    type(amount, '5');
    expect(selections()).toMatchObject([{ kind: 'TARGET', amount_cents: 500 }]);
    const total = within(dialog).getByTestId('staged-total');
    expect(total.firstElementChild).toHaveTextContent('$7.50');
    expect(total.lastElementChild).toHaveTextContent('$12.50');
    expect(within(dialog).getByTestId('progress-preview')).toHaveStyle({ width: '62.5%' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(screen.getByLabelText('Amount for Race entry')).toHaveValue('');
    expect(selections()).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add $10.00' }));
    expect(screen.getByLabelText('Amount for Race entry')).toHaveValue('10.00');
  });

  it('copies a pinned donate link (#400)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    show();
    await openRow('Race entry');
    fireEvent.click(button('Copy a link that starts a donation with this target selected'));
    expect(writeText).toHaveBeenCalledWith('http://localhost:3000/donate/marathon?target=g1');
    await screen.findByText('Copied!');
  });

  it('clears every target pick in one click, other categories kept (#518)', async () => {
    mocks.getTargets.mockResolvedValue([target, { ...target, id: 'g2', title: 'New couch' }]);
    mocks.getRewards.mockResolvedValue([reward]);
    show({ selections: [targetPick(250), targetPick(100, 'g2'), rewardPick()] });
    fireEvent.click(await screen.findByRole('button', { name: 'Clear targets' }));
    expect(selections()).toMatchObject([{ kind: 'REWARD' }]);
    // With nothing to clear the heading button is gone, not disabled (#576 d).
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
});

describe('rewards', () => {
  beforeEach(() => mocks.getRewards.mockResolvedValue([reward]));

  it('Add puts in one, then the button becomes a stepper (#50)', async () => {
    show();
    const el = await row('T-shirt');
    expect(el).toHaveTextContent('$10.00');
    fireEvent.click(button('Add T-shirt'));
    expect(el).toHaveTextContent('You:$10.00');
    fireEvent.click(button('Increase quantity of T-shirt'));
    expect(el).toHaveTextContent('You:$20.00');
    expect(selections()).toMatchObject([{ quantity: 2, amount_cents: 2000 }]);
    fireEvent.click(button('Decrease quantity of T-shirt'));
    fireEvent.click(button('Decrease quantity of T-shirt'));
    expect(selections()).toEqual([]);
    expect(button('Add T-shirt')).toBeInTheDocument();
  });

  it('stops the stepper at the limit (#67)', async () => {
    mocks.getRewards.mockResolvedValue([{ ...reward, quantity_total: 5, quantity_claimed: 4 }]);
    show();
    expect(await row('T-shirt')).toHaveTextContent('$10.00 · 1 left');
    fireEvent.click(button('Add T-shirt'));
    expect(button('Increase quantity of T-shirt')).toBeDisabled();
  });

  it('says Sold out or Unavailable, with no button', async () => {
    mocks.getRewards.mockResolvedValue([
      { ...reward, quantity_total: 5, quantity_claimed: 5 },
      { ...reward, id: 'r2', title: 'Old pin', is_active: false },
      { ...reward, id: 'r3', title: 'Hat', variants: [{ ...large, is_active: false }] },
    ]);
    show();
    expect(await row('T-shirt')).toHaveTextContent('Sold out');
    expect(await row('Old pin')).toHaveTextContent('Unavailable');
    expect(await row('Hat')).toHaveTextContent('Unavailable');
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
    // The row still opens, to read about it.
    await openRow('T-shirt');
    expect(button('Sold out')).toBeDisabled();
  });

  it('asks for the option in the dialog, and keeps options as separate lines (#67)', async () => {
    mocks.getRewards.mockResolvedValue([{ ...reward, variants: [large, small] }]);
    show();
    await row('T-shirt');
    fireEvent.click(button('Add T-shirt'));
    const dialog = screen.getByRole('dialog');
    expect(selections()).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add $10.00' }));
    type(screen.getByLabelText('Choose an option'), 'v-small');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add $10.00' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Increase quantity of T-shirt' }));
    expect(selections()).toMatchObject([
      { variant_id: 'v-large', amount_cents: 1000 },
      { variant_id: 'v-small', quantity: 2, amount_cents: 2000 },
    ]);
    fireEvent.click(button('Done'));
    expect(await row('T-shirt')).toHaveTextContent('You:$30.00');
    // "Edit" opens it again, on an option that is picked.
    fireEvent.click(button('Edit T-shirt'));
    expect(screen.getByLabelText('Choose an option')).toHaveValue('v-large');
  });

  it('asks an optional question in the dialog and saves later changes to it (#78, #80)', async () => {
    mocks.getRewards.mockResolvedValue([{ ...reward, type: 'SHOUTOUT' }]);
    show();
    await row('T-shirt');
    fireEvent.click(button('Add T-shirt'));
    const answer = screen.getByLabelText('Shoutout message (optional)');
    expect(answer).toHaveAttribute('maxLength', '200');
    expect(screen.getByText('0/200')).toBeInTheDocument();
    type(answer, 'Good\nluck');
    expect(screen.getByText('9/200')).toBeInTheDocument();
    fireEvent.click(button('Add $10.00'));
    expect(selections()).toMatchObject([{ data: { message: 'Good luck' } }]);
    type(answer, 'Hi');
    expect(selections()).toMatchObject([{ data: { message: 'Hi' } }]);
    fireEvent.click(button('Remove'));
    expect(selections()).toEqual([]);
  });

  it('requires the answer to a labelled question, before and after it is added (#78, #80)', async () => {
    mocks.getRewards.mockResolvedValue([
      { ...reward, type: 'CUSTOM', custom_type_label: 'Your game pick' },
    ]);
    show();
    await openRow('T-shirt');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(button('Add $10.00'));
    expect(screen.getByRole('alert')).toHaveTextContent('Your game pick is required.');
    expect(selections()).toEqual([]);
    type(screen.getByLabelText('Your game pick'), 'Celeste');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(button('Add $10.00'));
    expect(selections()).toMatchObject([{ data: { data: 'Celeste' } }]);
    // A blanked answer is an error; the reward keeps its last valid one.
    type(screen.getByLabelText('Your game pick'), '');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(selections()).toMatchObject([{ data: { data: 'Celeste' } }]);
  });

  it('keeps the fallback question optional (#78)', async () => {
    mocks.getRewards.mockResolvedValue([{ ...reward, type: 'CUSTOM', custom_type_label: null }]);
    show();
    await openRow('T-shirt');
    expect(screen.getByLabelText('Additional info (optional)')).toBeInTheDocument();
    fireEvent.click(button('Add $10.00'));
    expect(selections()).toHaveLength(1);
  });

  it('explains the reward type, with a link to Help (#78)', async () => {
    show();
    const dialog = await openRow('T-shirt');
    expect(within(dialog).getByRole('tooltip')).toHaveTextContent(REWARD_TYPE_DEFINITIONS.PHYSICAL);
    expect(screen.getByRole('link', { name: 'More in Help' })).toHaveAttribute(
      'href',
      '/help#reward-types',
    );
  });

  it('copies a pinned donate link, with the option on screen (#400, #67)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mocks.getRewards.mockResolvedValue([{ ...reward, variants: [large, small] }]);
    show();
    await openRow('T-shirt');
    type(screen.getByLabelText('Choose an option'), 'v-small');
    fireEvent.click(button('Copy a link that starts a donation with this reward selected'));
    expect(writeText).toHaveBeenCalledWith(
      'http://localhost:3000/donate/marathon?reward=r1&variant=size%3DSmall',
    );
    await screen.findByText('Copied!');
  });

  it('clears every reward pick in one click, options included, other categories kept (#518, #529)', async () => {
    mocks.getRewards.mockResolvedValue([
      { ...reward, variants: [large, small] },
      { ...reward, id: 'r2', title: 'Poster' },
    ]);
    mocks.getTargets.mockResolvedValue([target]);
    show({
      selections: [
        rewardPick('r1', { variant_id: 'v-large' }),
        rewardPick('r2', { quantity: 2 }),
        targetPick(250),
      ],
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Clear rewards' }));
    expect(selections()).toMatchObject([{ kind: 'TARGET' }]);
    expect(screen.queryByRole('button', { name: 'Clear rewards' })).toBeNull();
  });

  it('shows the picture small beside the title and large in the dialog', async () => {
    mocks.getRewards.mockResolvedValue([
      { ...reward, image_url: '/shirt.png' },
      { ...reward, id: 'r2', title: 'Poster' },
    ]);
    show();
    const el = await row('T-shirt');
    const thumbnail = el.querySelector('img')!;
    expect(thumbnail).toHaveAttribute('src', '/shirt.png');
    expect(thumbnail).toHaveAttribute('alt', '');
    expect(within(await row('Poster')).getByTestId('reward-placeholder')).toBeInTheDocument();
    await openRow('T-shirt');
    expect(screen.getByRole('img', { name: 'T-shirt' })).toHaveAttribute('src', '/shirt.png');
    // A picture that does not load gives way to the placeholder.
    fireEvent.error(thumbnail);
    expect(within(el).getByTestId('reward-placeholder')).toBeInTheDocument();
  });
});
