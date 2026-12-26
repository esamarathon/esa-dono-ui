import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { DraftPledgeProvider, useDraftPledge } from '../../src/context/DraftPledgeContext';

vi.mock('../../src/api/rewards', () => ({ getRewards: vi.fn() }));
vi.mock('../../src/api/polls', () => ({ getPolls: vi.fn() }));
vi.mock('../../src/api/targets', () => ({ getTargets: vi.fn() }));
vi.mock('../../src/api/channels', () => ({ getChannels: vi.fn() }));
vi.mock('../../src/api/donor', () => ({ getDonor: vi.fn() }));
vi.mock('../../src/api/pledge', () => ({
  createPledge: vi.fn(),
  reconcilePledge: vi.fn(),
  cancelPledge: vi.fn(),
  continuePledge: vi.fn(),
  getDefaultTargetPreview: vi.fn(),
}));
import { getRewards } from '../../src/api/rewards';
import { getPolls } from '../../src/api/polls';
import { getTargets } from '../../src/api/targets';
import { getChannels } from '../../src/api/channels';

type Ctx = ReturnType<typeof useDraftPledge>;
let ctx: Ctx | null = null;
function Probe() {
  ctx = useDraftPledge();
  return null;
}

/**
 * Structural edits wait for the provider's foreground catalog refresh (#403),
 * which resolves a tick after `loading` flips. Retry the edit until its effect
 * is observable, so the test never races that lock.
 */
async function eventually(run: () => void, landed: () => void) {
  await waitFor(() => {
    run();
    landed();
  });
}

function seedDraft() {
  localStorage.setItem(
    'donation_draft_v1',
    JSON.stringify({
      id: 'draft-one',
      updatedAt: Date.now(),
      amountCents: 3000,
      selections: [
        {
          kind: 'POLL_VOTE',
          target_id: 'o1',
          poll_id: 'p1',
          amount_cents: 200,
          insertion_order: 0,
          variant_id: null,
        },
      ],
      channelId: 'c1',
      eventSlug: null,
      path: '/donate',
      comment: '',
      displayName: '',
      lastStep: 'browse',
      tab: 'polls',
      pendingToken: null,
    }),
  );
}

function mount() {
  return render(
    <DraftPledgeProvider>
      <Probe />
    </DraftPledgeProvider>,
  );
}

beforeEach(() => {
  ctx = null;
  vi.mocked(getRewards).mockResolvedValue([]);
  vi.mocked(getTargets).mockResolvedValue([
    {
      id: 'g1',
      title: 'Glitch run',
      channel_id: null,
      event_id: 'e1',
      is_active: true,
      is_complete: false,
      current_cents: 0,
      target_cents: 10000,
    },
  ] as never);
  vi.mocked(getPolls).mockResolvedValue([
    {
      id: 'p1',
      title: 'Which run',
      channel_id: null,
      event_id: 'e1',
      is_active: true,
      ends_at: null,
      allow_custom_entries: false,
      options: [
        { id: 'o1', label: 'A', poll_id: 'p1', status: 'ACTIVE' },
        { id: 'o2', label: 'B', poll_id: 'p1', status: 'ACTIVE' },
      ],
    },
  ] as never);
  vi.mocked(getChannels).mockResolvedValue([
    { id: 'c1', name: 'Main', slug: 'main', event_id: 'e1', is_active: true },
  ] as never);
});

describe('draft auto-allocation opt-out (#516)', () => {
  it('removal survives amount and pick changes and a remount; undo restores the money', async () => {
    seedDraft();
    const first = mount();
    await waitFor(() => expect(ctx!.loading).toBe(false));
    // Today's behaviour before the removal: the rest of the donation is added.
    expect(ctx!.plan!.top_up_rows).toEqual([{ selection_index: 0, amount_cents: 2800 }]);
    await eventually(
      () => ctx!.setAutoOptOut('poll', true),
      () =>
        expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).autoOptOut).toEqual({
          poll: true,
          target: false,
        }),
    );
    expect(ctx!.plan!.top_up_rows).toEqual([]);
    // Changing the amount keeps the removal.
    await eventually(
      () => ctx!.confirmAmount(5000, 'browse'),
      () => expect(ctx!.plan!.pledge_amount_cents).toBe(5000),
    );
    expect(ctx!.plan!.top_up_rows).toEqual([]);
    // Changing the picks keeps it too: no top-up reappears on a new pick.
    await eventually(
      () => ctx!.removeSelection('POLL_VOTE', 'o1'),
      () => expect(ctx!.plan!.usage_cents).toMatchObject({ poll: 0 }),
    );
    await eventually(
      () =>
        ctx!.addSelection({
          kind: 'POLL_VOTE',
          target_id: 'o2',
          poll_id: 'p1',
          amount_cents: 500,
          variant_id: null,
        }),
      () => expect(ctx!.plan!.usage_cents).toMatchObject({ poll: 500 }),
    );
    expect(ctx!.plan!.top_up_rows).toEqual([]);
    // A remount (reload, back-navigation) reads the draft and keeps the removal.
    first.unmount();
    mount();
    await waitFor(() => expect(ctx!.loading).toBe(false));
    expect(ctx!.plan!.top_up_rows).toEqual([]);
    // Undo restores exactly today's automatic money.
    await eventually(
      () => ctx!.setAutoOptOut('poll', false),
      () => expect(ctx!.plan!.top_up_rows).toEqual([{ selection_index: 0, amount_cents: 4500 }]),
    );
  });

  it('the categories are independent: removing polls never removes targets', async () => {
    seedDraft();
    mount();
    await waitFor(() => expect(ctx!.loading).toBe(false));
    await eventually(
      () => ctx!.setAutoOptOut('poll', true),
      () =>
        expect(JSON.parse(localStorage.getItem('donation_draft_v1')!).autoOptOut).toEqual({
          poll: true,
          target: false,
        }),
    );
    await eventually(
      () =>
        ctx!.addSelection({
          kind: 'TARGET',
          target_id: 'g1',
          amount_cents: 500,
          variant_id: null,
        }),
      () => expect(ctx!.plan!.usage_cents).toMatchObject({ target: 500 }),
    );
    // The target pick still receives its top-up; only the poll top-up is gone.
    expect(ctx!.plan!.top_up_rows).toEqual([{ selection_index: 1, amount_cents: 2500 }]);
  });
});
