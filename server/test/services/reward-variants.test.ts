import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { planPledge, type PledgeSelection } from '@dono/shared';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import { claimRewardTx, type WalletSpend } from '../../services/spend.js';
import { createPledge } from '../../services/pledge.js';
import { reverseClaimRowTx } from '../../services/reversalPolicy.js';
import { createReward, updateReward } from '../../services/incentiveLifecycle.js';
import { DEFAULT_EVENT_ID, createTestChannel, ensureDefaultEvent } from '../helpers/fixtures.js';

const prisma = createDatabaseClient();
let wallet: WalletSpend;

beforeAll(async () => {
  await ensureDefaultEvent(prisma);
  wallet = { mode: 'wallet', channel_id: (await createTestChannel(prisma)).id };
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function makeDonor(tag: string) {
  return prisma.donor.create({
    data: {
      email: `${tag}-${Date.now()}-${Math.random()}@example.com`,
      balance_remaining: 1_000_000,
      total_donated: 1_000_000,
    },
  });
}

/** A DIGITAL reward with optional caps and variant rows (#67). */
async function makeReward(
  tag: string,
  data: {
    quantity_total?: number | null;
    max_per_donation?: number | null;
    max_per_account?: number | null;
    variants?: { options: Record<string, string>; quantity_total?: number | null }[];
  } = {},
) {
  return createReward({
    title: `Variants ${tag}`,
    type: 'DIGITAL',
    cost_cents: 500,
    quantity_total: data.quantity_total ?? null,
    max_per_donation: data.max_per_donation ?? null,
    max_per_account: data.max_per_account ?? null,
    event_id: DEFAULT_EVENT_ID,
    variants: data.variants?.map((v, index) => ({ ...v, sort_order: index })),
  });
}

/** A variant-less claim of one unit, in the transaction spend expects (S3). */
function claim(donorId: string, rewardId: string) {
  return prisma.$transaction((tx) => claimRewardTx(tx, donorId, rewardId, null, null, 1, wallet));
}

describe('reward variants (#67)', () => {
  it('requires a named variant on a reward that has rows, and validates it', async () => {
    const donor = await makeDonor('vreq');
    const reward = await makeReward('vreq', {
      variants: [{ options: { size: 'Large' } }, { options: { size: 'Small' } }],
    });
    const large = reward.variants.find((v) => v.options_key === 'size=Large')!;
    await expect(claim(donor.id, reward.id)).rejects.toMatchObject({
      status: 400,
      message: 'Reward variant required',
    });
    await expect(
      prisma.$transaction((tx) =>
        claimRewardTx(tx, donor.id, reward.id, 'not-a-variant', null, 1, wallet),
      ),
    ).rejects.toMatchObject({ status: 400, message: 'Reward variant unavailable' });
    const { claim_ids } = await prisma.$transaction((tx) =>
      claimRewardTx(tx, donor.id, reward.id, large.id, null, 2, wallet),
    );
    const rows = await prisma.rewardClaim.findMany({ where: { id: { in: claim_ids } } });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.variant_id === large.id)).toBe(true);
    const after = await prisma.reward.findUniqueOrThrow({ where: { id: reward.id } });
    const variantAfter = await prisma.rewardVariant.findUniqueOrThrow({ where: { id: large.id } });
    expect(after.quantity_claimed).toBe(2);
    expect(variantAfter.quantity_claimed).toBe(2);
  });

  it('layers the variant sub-cap ON the shared pool: both are enforced', async () => {
    const donor = await makeDonor('vstock');
    const reward = await makeReward('vstock', {
      quantity_total: 5,
      variants: [
        { options: { color: 'Red' }, quantity_total: 1 },
        { options: { color: 'Blue' }, quantity_total: null },
      ],
    });
    const red = reward.variants.find((v) => v.options_key === 'color=Red')!;
    const blue = reward.variants.find((v) => v.options_key === 'color=Blue')!;
    await prisma.$transaction((tx) =>
      claimRewardTx(tx, donor.id, reward.id, red.id, null, 1, wallet),
    );
    // The variant sub-cap blocks Red while the shared pool still has stock.
    await expect(
      prisma.$transaction((tx) => claimRewardTx(tx, donor.id, reward.id, red.id, null, 1, wallet)),
    ).rejects.toMatchObject({
      status: 400,
      message: 'Reward sold out',
    });
    // Blue draws the shared pool only: 4 more fit, the 5th hits the shared cap.
    for (let i = 0; i < 4; i++)
      await prisma.$transaction((tx) =>
        claimRewardTx(tx, donor.id, reward.id, blue.id, null, 1, wallet),
      );
    await expect(
      prisma.$transaction((tx) => claimRewardTx(tx, donor.id, reward.id, blue.id, null, 1, wallet)),
    ).rejects.toMatchObject({
      status: 400,
      message: 'Reward sold out',
    });
  });
});

describe('quantity caps (#67)', () => {
  it('hard-400s a per-donation over-cap line in createPledge, across same-unit lines', async () => {
    const donor = await makeDonor('vcap');
    const channel = await createTestChannel(prisma);
    const reward = await makeReward('vcap', {
      max_per_donation: 5,
      variants: [{ options: { size: 'M' } }],
    });
    const variant = reward.variants[0]!;
    const draft_id = crypto.randomUUID();
    const selection: PledgeSelection = {
      kind: 'REWARD',
      target_id: reward.id,
      amount_cents: 500 * 3,
      insertion_order: 0,
      quantity: 3,
      unit_price_cents: 500,
      reward_type: 'DIGITAL',
      variant_id: variant.id,
    };
    const base = {
      draft_id,
      pledge_amount_cents: 500 * 6,
      channel_id: channel.id,
      walletDonorId: donor.id,
      items: [
        { kind: 'REWARD' as const, target_id: reward.id, variant_id: variant.id, quantity: 3 },
        { kind: 'REWARD' as const, target_id: reward.id, variant_id: variant.id, quantity: 3 },
      ],
    };
    await expect(
      createPledge({
        ...base,
        plan: planPledge({
          pledge_amount_cents: base.pledge_amount_cents,
          selections: [selection, { ...selection, insertion_order: 1 }],
          available_wallet_cents: 0,
        }),
      }),
    ).rejects.toMatchObject({ status: 400, message: 'Reward limit per donation reached' });
  });

  it('hard-400s a createPledge line over the per-account cap, counting every claim row', async () => {
    const donor = await makeDonor('vplacct');
    const channel = await createTestChannel(prisma);
    const reward = await makeReward('vplacct', {
      max_per_account: 2,
      variants: [{ options: { size: 'M' } }],
    });
    const variant = reward.variants[0]!;
    // One lifetime unit is already claimed; one reversed row adds another and
    // still counts — the cap is the donor's existing rows, not their live ones.
    const first = await prisma.$transaction((tx) =>
      claimRewardTx(tx, donor.id, reward.id, variant.id, null, 1, wallet),
    );
    const row = await prisma.rewardClaim.findUniqueOrThrow({
      where: { id: first.claim_ids[0]! },
    });
    await prisma.$transaction((tx) => reverseClaimRowTx(tx, row, 'test-admin'));
    await prisma.$transaction((tx) =>
      claimRewardTx(tx, donor.id, reward.id, variant.id, null, 1, wallet),
    );
    const draft_id = crypto.randomUUID();
    const selection: PledgeSelection = {
      kind: 'REWARD',
      target_id: reward.id,
      amount_cents: 500,
      insertion_order: 0,
      quantity: 1,
      unit_price_cents: 500,
      reward_type: 'DIGITAL',
      variant_id: variant.id,
    };
    await expect(
      createPledge({
        draft_id,
        pledge_amount_cents: 500,
        channel_id: channel.id,
        walletDonorId: donor.id,
        items: [{ kind: 'REWARD', target_id: reward.id, variant_id: variant.id, quantity: 1 }],
        plan: planPledge({
          pledge_amount_cents: 500,
          selections: [selection],
          available_wallet_cents: 0,
        }),
      }),
    ).rejects.toMatchObject({ status: 400, message: 'Reward limit per account reached' });
  });

  /** A guest pledge (email, no wallet session) of `quantity` units of one variant. */
  function guestPledge(
    email: string,
    channelId: string,
    reward: { id: string },
    variantId: string,
    quantity = 1,
  ) {
    const selection: PledgeSelection = {
      kind: 'REWARD',
      target_id: reward.id,
      amount_cents: 500 * quantity,
      insertion_order: 0,
      quantity,
      unit_price_cents: 500,
      reward_type: 'DIGITAL',
      variant_id: variantId,
    };
    return createPledge({
      email,
      draft_id: crypto.randomUUID(),
      pledge_amount_cents: 500 * quantity,
      channel_id: channelId,
      items: [{ kind: 'REWARD', target_id: reward.id, variant_id: variantId, quantity }],
      plan: planPledge({
        pledge_amount_cents: 500 * quantity,
        selections: [selection],
        available_wallet_cents: null,
      }),
    });
  }

  it('caps a guest pledge by the email donor’s existing claims at staging', async () => {
    const donor = await makeDonor('vguestcap');
    const channel = await createTestChannel(prisma);
    const reward = await makeReward('vguestcap', {
      max_per_account: 1,
      variants: [{ options: { size: 'M' } }],
    });
    const variant = reward.variants[0]!;
    await prisma.$transaction((tx) =>
      claimRewardTx(tx, donor.id, reward.id, variant.id, null, 1, wallet),
    );
    // Intake lower-cases and trims the payment email; staging resolves it alike.
    await expect(
      guestPledge(` ${donor.email.toUpperCase()} `, channel.id, reward, variant.id),
    ).rejects.toMatchObject({ status: 400, message: 'Reward limit per account reached' });
  });

  it('counts the donor’s other open pledges against the per-account cap at staging', async () => {
    const donor = await makeDonor('vopencap');
    const channel = await createTestChannel(prisma);
    const reward = await makeReward('vopencap', {
      max_per_account: 1,
      variants: [{ options: { size: 'M' } }],
    });
    const variant = reward.variants[0]!;
    await guestPledge(donor.email, channel.id, reward, variant.id);
    await expect(guestPledge(donor.email, channel.id, reward, variant.id)).rejects.toMatchObject({
      status: 400,
      message: 'Reward limit per account reached',
    });
  });

  it('stages a variant line with variant_id when within the cap', async () => {
    const donor = await makeDonor('vstage');
    const channel = await createTestChannel(prisma);
    const reward = await makeReward('vstage', {
      max_per_donation: 5,
      variants: [{ options: { size: 'L' } }],
    });
    const variant = reward.variants[0]!;
    const draft_id = crypto.randomUUID();
    const pledge_amount_cents = 1500;
    const selection: PledgeSelection = {
      kind: 'REWARD',
      target_id: reward.id,
      amount_cents: 500 * 3,
      insertion_order: 0,
      quantity: 3,
      unit_price_cents: 500,
      reward_type: 'DIGITAL',
      variant_id: variant.id,
    };
    await createPledge({
      draft_id,
      pledge_amount_cents,
      channel_id: channel.id,
      walletDonorId: donor.id,
      items: [{ kind: 'REWARD', target_id: reward.id, variant_id: variant.id, quantity: 3 }],
      plan: planPledge({
        pledge_amount_cents,
        selections: [selection],
        available_wallet_cents: donor.balance_remaining,
      }),
    });
    const item = await prisma.pledgeItem.findFirstOrThrow({
      where: { pledge: { draft_id }, kind: 'REWARD' },
    });
    expect(item.variant_id).toBe(variant.id);
  });

  it('bounds the claim request by max_per_donation', async () => {
    const donor = await makeDonor('vreqcap');
    const reward = await makeReward('vreqcap', { max_per_donation: 2 });
    await expect(
      prisma.$transaction((tx) => claimRewardTx(tx, donor.id, reward.id, null, null, 3, wallet)),
    ).rejects.toMatchObject({
      status: 400,
      message: 'Reward limit per donation reached',
    });
    await prisma.$transaction((tx) =>
      claimRewardTx(tx, donor.id, reward.id, null, null, 2, wallet),
    );
  });

  it('caps per account across donations for life; a reversal does NOT free the cap', async () => {
    const donor = await makeDonor('vacct');
    const reward = await makeReward('vacct', { max_per_account: 2 });
    const first = await claim(donor.id, reward.id);
    await claim(donor.id, reward.id);
    await expect(claim(donor.id, reward.id)).rejects.toMatchObject({
      status: 400,
      message: 'Reward limit per account reached',
    });
    // A reversal is an undone entitlement, not undone history: it frees the
    // stock but never the donor's lifetime quota (#67).
    const row = await prisma.rewardClaim.findUniqueOrThrow({
      where: { id: first.claim_ids[0]! },
    });
    await prisma.$transaction((tx) => reverseClaimRowTx(tx, row, 'test-admin'));
    expect(
      (await prisma.reward.findUniqueOrThrow({ where: { id: reward.id } })).quantity_claimed,
    ).toBe(1);
    await expect(claim(donor.id, reward.id)).rejects.toMatchObject({
      status: 400,
      message: 'Reward limit per account reached',
    });
  });
});

describe('variant replace-set (#67/D5/D6)', () => {
  it('keeps ids on corrections, deletes claimless rows, and blocks claimed ones', async () => {
    const donor = await makeDonor('vset');
    const reward = await makeReward('vset', {
      variants: [{ options: { size: 'M' } }, { options: { size: 'XL' } }],
    });
    const medium = reward.variants.find((v) => v.options_key === 'size=M')!;
    const xl = reward.variants.find((v) => v.options_key === 'size=XL')!;
    await prisma.$transaction((tx) =>
      claimRewardTx(tx, donor.id, reward.id, medium.id, null, 1, wallet),
    );
    // XL has no claims: omitted rows are removed; Medium is corrected in place.
    const updated = await updateReward(reward.id, {
      variants: [{ id: medium.id, options: { size: 'Medium' }, is_active: false }],
    });
    const rows = await prisma.rewardVariant.findMany({ where: { reward_id: reward.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(medium.id);
    expect(rows[0]!.options_key).toBe('size=Medium');
    expect(rows[0]!.is_active).toBe(false);
    expect(updated.variants).toHaveLength(1);
    expect(
      (await prisma.rewardClaim.findFirstOrThrow({ where: { reward_id: reward.id } })).variant_id,
    ).toBe(medium.id);
    expect(await prisma.rewardVariant.findUnique({ where: { id: xl.id } })).toBeNull();
    // Removing a claimed row is blocked: claims are allocation history.
    await expect(updateReward(reward.id, { variants: [] })).rejects.toMatchObject({
      status: 409,
      message: 'This has allocation history. Deactivate it instead.',
    });
  });

  it('swaps labels between kept rows in one save, keeping ids and claims', async () => {
    const donor = await makeDonor('vswap');
    const reward = await makeReward('vswap', {
      variants: [{ options: { size: 'S' } }, { options: { size: 'M' } }],
    });
    const x = reward.variants.find((v) => v.options_key === 'size=S')!;
    const y = reward.variants.find((v) => v.options_key === 'size=M')!;
    await prisma.$transaction((tx) =>
      claimRewardTx(tx, donor.id, reward.id, x.id, null, 1, wallet),
    );
    await updateReward(reward.id, {
      variants: [
        { id: x.id, options: { size: 'M' } },
        { id: y.id, options: { size: 'S' } },
      ],
    });
    const rows = await prisma.rewardVariant.findMany({ where: { reward_id: reward.id } });
    expect(rows.find((r) => r.id === x.id)!.options_key).toBe('size=M');
    expect(rows.find((r) => r.id === y.id)!.options_key).toBe('size=S');
    expect(
      (await prisma.rewardClaim.findFirstOrThrow({ where: { reward_id: reward.id } })).variant_id,
    ).toBe(x.id);
  });

  it('rotates labels across three kept rows in one save', async () => {
    const reward = await makeReward('vrot', {
      variants: [
        { options: { size: 'S' } },
        { options: { size: 'M' } },
        { options: { size: 'L' } },
      ],
    });
    const [a, b, c] = ['S', 'M', 'L'].map((s) =>
      reward.variants.find((v) => v.options_key === `size=${s}`)!,
    );
    await updateReward(reward.id, {
      variants: [
        { id: a!.id, options: { size: 'M' } },
        { id: b!.id, options: { size: 'L' } },
        { id: c!.id, options: { size: 'S' } },
      ],
    });
    const rows = await prisma.rewardVariant.findMany({ where: { reward_id: reward.id } });
    const key = (id: string) => rows.find((r) => r.id === id)!.options_key;
    expect([key(a!.id), key(b!.id), key(c!.id)]).toEqual(['size=M', 'size=L', 'size=S']);
  });

  it('rejects duplicate option combinations', async () => {
    const reward = await makeReward('vdup');
    await expect(
      updateReward(reward.id, {
        variants: [
          { options: { size: 'M', color: 'Red' } },
          { options: { color: 'Red', size: 'M' } },
        ],
      }),
    ).rejects.toMatchObject({ status: 400, message: 'Duplicate reward variant' });
  });
});

describe('variant-less rewards (#67 regression)', () => {
  it('keeps claiming without a variant and stamps variant_id null', async () => {
    const donor = await makeDonor('vless');
    const reward = await makeReward('vless', { max_per_account: 2 });
    const { claim_ids } = await claim(donor.id, reward.id);
    const row = await prisma.rewardClaim.findUniqueOrThrow({ where: { id: claim_ids[0]! } });
    expect(row.variant_id).toBeNull();
  });
});

describe('variant removal vs unpaid pledges (#67)', () => {
  async function pledgeOn(variantId: string, rewardId: string, status: string, format: string) {
    return prisma.pendingPledge.create({
      data: {
        pledge_token: `vr-${Date.now()}-${Math.random()}`,
        format,
        status,
        ...(format === 'POOLED'
          ? {
              pledge_amount_cents: 500,
              new_money_cents: 500,
              draft_id: `vr-draft-${Math.random()}`,
              confirmed_plan: '{}',
            }
          : {}),
        expires_at: new Date(Date.now() + 3_600_000),
        items: {
          create: { kind: 'REWARD', target_id: rewardId, amount_cents: 500, variant_id: variantId },
        },
      },
    });
  }

  it.each([
    ['POOLED', 'OPEN'],
    ['POOLED', 'PAYMENT_REVIEW'],
    ['POOLED', 'EXPIRED'],
    ['POOLED', 'CANCELLED'],
    ['LEGACY', 'OPEN'],
  ])('blocks removal while a %s %s pledge can still be fulfilled', async (format, status) => {
    const reward = await makeReward('vrem', { variants: [{ options: { size: 'M' } }] });
    const variant = reward.variants[0]!;
    const pledge = await pledgeOn(variant.id, reward.id, status, format);
    await expect(updateReward(reward.id, { variants: [] })).rejects.toMatchObject({ status: 409 });
    const item = await prisma.pledgeItem.findFirstOrThrow({ where: { pledge_id: pledge.id } });
    expect(item.variant_id).toBe(variant.id);
  });

  it.each([
    ['LEGACY', 'EXPIRED'],
    ['LEGACY', 'CANCELLED'],
  ])('allows removal for a %s %s pledge (cash-only late receipt)', async (format, status) => {
    const reward = await makeReward('vrem2', { variants: [{ options: { size: 'M' } }] });
    await pledgeOn(reward.variants[0]!.id, reward.id, status, format);
    await updateReward(reward.id, { variants: [] });
    expect(await prisma.rewardVariant.count({ where: { reward_id: reward.id } })).toBe(0);
  });
});

describe('adding the first variants vs pending base-unit pledges (#67)', () => {
  async function baseLine(rewardId: string, status: string, format: string) {
    return prisma.pendingPledge.create({
      data: {
        pledge_token: `fv-${Date.now()}-${Math.random()}`,
        format,
        status,
        ...(format === 'POOLED'
          ? {
              pledge_amount_cents: 500,
              new_money_cents: 500,
              draft_id: `fv-draft-${Math.random()}`,
              confirmed_plan: '{}',
            }
          : {}),
        expires_at: new Date(Date.now() + 3_600_000),
        items: { create: { kind: 'REWARD', target_id: rewardId, amount_cents: 500 } },
      },
    });
  }

  it.each([
    ['POOLED', 'OPEN'],
    ['POOLED', 'EXPIRED'],
    ['LEGACY', 'OPEN'],
  ])(
    'refuses the first variants while a %s %s pledge holds a variant-less line',
    async (format, status) => {
      const reward = await makeReward('fv1');
      await baseLine(reward.id, status, format);
      await expect(
        updateReward(reward.id, { variants: [{ options: { size: 'M' } }] }),
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining('without an option'),
      });
      expect(await prisma.rewardVariant.count({ where: { reward_id: reward.id } })).toBe(0);
    },
  );

  it('allows the first variants when the variant-less pledge cannot be fulfilled', async () => {
    const reward = await makeReward('fv2');
    await baseLine(reward.id, 'EXPIRED', 'LEGACY');
    await updateReward(reward.id, { variants: [{ options: { size: 'M' } }] });
    expect(await prisma.rewardVariant.count({ where: { reward_id: reward.id } })).toBe(1);
  });

  it('allows the first variants when the pending line is for another reward', async () => {
    const reward = await makeReward('fv3');
    const other = await makeReward('fv3-other');
    await baseLine(other.id, 'OPEN', 'POOLED');
    await updateReward(reward.id, { variants: [{ options: { size: 'M' } }] });
    expect(await prisma.rewardVariant.count({ where: { reward_id: reward.id } })).toBe(1);
  });
});

describe('variants must match option_sets (#67)', () => {
  const sizeSets = [{ name: 'size', values: ['S', 'M'] }] as never;
  const base = {
    type: 'DIGITAL' as const,
    cost_cents: 500,
    quantity_total: null,
    event_id: DEFAULT_EVENT_ID,
  };

  it('rejects unknown option names and values on update and create', async () => {
    const reward = await createReward({ ...base, title: 'OS upd', option_sets: sizeSets });
    await expect(
      updateReward(reward.id, { variants: [{ options: { colour: 'Red' } }] }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      updateReward(reward.id, { variants: [{ options: { size: 'XL' } }] }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      updateReward(reward.id, { variants: [{ options: { size: 'S', colour: 'Red' } }] }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createReward({
        ...base,
        title: 'OS new',
        option_sets: sizeSets,
        variants: [{ options: { colour: 'Red' } }],
      }),
    ).rejects.toMatchObject({ status: 400 });
    const ok = await updateReward(reward.id, { variants: [{ options: { size: 'M' } }] });
    expect(ok.variants).toHaveLength(1);
  });

  it('validates submitted variants against option_sets sent in the same save', async () => {
    const reward = await createReward({ ...base, title: 'OS same' });
    await expect(
      updateReward(reward.id, {
        option_sets: sizeSets,
        variants: [{ options: { colour: 'Red' } }],
      }),
    ).rejects.toMatchObject({ status: 400 });
    const stored = await prisma.reward.findUnique({ where: { id: reward.id } });
    expect(stored!.option_sets).toBeNull();
  });

  it('rejects an option_sets change existing rows do not fit, and rolls back', async () => {
    const reward = await createReward({
      ...base,
      title: 'OS strand',
      variants: [{ options: { colour: 'Red' } }],
    });
    await expect(updateReward(reward.id, { option_sets: sizeSets })).rejects.toMatchObject({
      status: 409,
    });
    const stored = await prisma.reward.findUnique({ where: { id: reward.id } });
    expect(stored!.option_sets).toBeNull();
    const ok = await updateReward(reward.id, {
      option_sets: sizeSets,
      variants: [{ options: { size: 'S' } }],
    });
    expect(ok.variants).toHaveLength(1);
  });

  it('keeps the old behaviour when option_sets is null', async () => {
    const reward = await createReward({
      ...base,
      title: 'OS null',
      variants: [{ options: { anything: 'goes' } }],
    });
    expect(reward.variants).toHaveLength(1);
    await expect(updateReward(reward.id, { option_sets: null })).resolves.toBeTruthy();
  });
});
