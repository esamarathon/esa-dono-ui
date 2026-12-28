// Import contract tests for server/scripts/crew-corner-import.ts.
//
// Load-bearing claims:
//  - dry-run writes nothing and plans exactly what --apply does;
//  - the mapping lands: goal → FundTarget, bidwar/open_bidwar → Poll (options
//    from the proposal), naming/chain/other → Reward (CUSTOM);
//  - imported incentives start INACTIVE and are stamped
//    "crew-corner:incentive:<id>"; re-runs update only stamped rows and never
//    touch hand-made incentives;
//  - a conflict is found before the first write, and a proposal that changed
//    type is never imported twice;
//  - the CLI only queues webhook messages — the server delivers them;
//  - every proposal in an imported status is accounted for; skips carry a
//    reason the operator must resolve.
//
// Crew Corner proposal ids are globally unique, so every test imports its own
// id base — one proposal must never land on two Events.

import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, it, expect, afterAll } from 'vitest';
import { createDatabaseClient } from '../../lib/databaseClient.js';
import {
  DEFAULT_STATUSES,
  incentiveExternalId,
  mapProposal,
  runImport,
  type CcExport,
  type CcProposal,
} from '../../scripts/crew-corner-import.js';

const prisma = createDatabaseClient();

afterAll(async () => {
  await prisma.$disconnect();
});

function proposal(
  over: Partial<CcProposal> & Pick<CcProposal, 'id' | 'type' | 'name'>,
): CcProposal {
  return {
    description: null,
    shortDescription: null,
    suggestedAmount: null,
    options: null,
    optionMaxLength: null,
    closeAtHint: null,
    postRun: false,
    changesRun: false,
    status: 'approved',
    category: { id: 1, name: 'Any%', game: 'Celeste' },
    ...over,
  };
}

/** Six proposals (ids base+1…base+6): 4 mappable, 1 needs a decision, 1 filtered. */
function fixture(base: number): CcProposal[] {
  return [
    proposal({ id: base + 1, type: 'goal', name: 'New capture card', suggestedAmount: 500 }),
    proposal({
      id: base + 2,
      type: 'bidwar',
      name: 'Character name',
      suggestedAmount: 50,
      options: ['Madeline', 'Theo', 'Badeline'],
    }),
    proposal({
      id: base + 3,
      type: 'open_bidwar',
      name: 'Open name war',
      options: [],
      optionMaxLength: 24,
    }),
    proposal({ id: base + 4, type: 'naming', name: 'Name the pot', suggestedAmount: 25 }),
    proposal({ id: base + 5, type: 'goal', name: 'No amount goal', status: 'shortlisted' }),
    proposal({
      id: base + 6,
      type: 'goal',
      name: 'Rejected goal',
      suggestedAmount: 10,
      status: 'rejected',
    }),
  ];
}

function exportWith(incentives: CcProposal[], slug: string): CcExport {
  return {
    event: {
      id: 5,
      slug,
      name: 'ESA Winter 2027',
      startsAt: '2027-02-27T17:00:00.000Z',
      endsAt: '2027-03-06T17:00:00.000Z',
      timeZone: 'Europe/Stockholm',
    },
    streams: [{ id: 3, name: `Stream 3 ${slug}`, ordering: 3 }],
    incentives,
  };
}

describe('mapProposal', () => {
  const rows = fixture(0);

  it('maps every proposal type to its dono incentive', () => {
    expect(mapProposal(rows[0]!, DEFAULT_STATUSES)).toMatchObject({
      mapping: { kind: 'TARGET', targetCents: 50_000 },
    });
    expect(mapProposal(rows[1]!, DEFAULT_STATUSES)).toMatchObject({
      mapping: {
        kind: 'POLL',
        allowCustomEntries: false,
        options: ['Madeline', 'Theo', 'Badeline'],
      },
    });
    expect(mapProposal(rows[2]!, DEFAULT_STATUSES)).toMatchObject({
      mapping: { kind: 'POLL', allowCustomEntries: true, maxEntryChars: 24 },
    });
    expect(mapProposal(rows[3]!, DEFAULT_STATUSES)).toMatchObject({
      mapping: { kind: 'REWARD', costCents: 2_500, customTypeLabel: 'Naming' },
    });
  });

  it('splits routine status filtering from decisions the operator must make', () => {
    expect(mapProposal(rows[4]!, DEFAULT_STATUSES)).toEqual({
      skip: 'goal without a suggested amount',
      notImported: false,
    });
    expect(mapProposal(rows[5]!, DEFAULT_STATUSES)).toMatchObject({ notImported: true });
  });

  it('keeps the status filter explicit: proposed needs --statuses', () => {
    const proposed = proposal({
      id: 90,
      type: 'goal',
      name: 'Uncurated goal',
      suggestedAmount: 100,
      status: 'proposed',
    });
    expect(mapProposal(proposed, DEFAULT_STATUSES)).toMatchObject({ notImported: true });
    expect(mapProposal(proposed, ['proposed'])).toMatchObject({
      mapping: { kind: 'TARGET', targetCents: 10_000 },
    });
  });
});

describe('runImport', () => {
  it('dry-run writes nothing and matches the applied run line for line', async () => {
    const slug = 'cc-plan-parity';
    const input = exportWith(fixture(100), slug);
    const dry = await runImport(input, { slug }, { apply: false });
    expect(dry.applied).toBe(false);
    expect(await prisma.event.findUnique({ where: { slug } })).toBeNull();

    const applied = await runImport(input, { slug }, { apply: true });
    expect({ ...dry, applied: true }).toEqual(applied);
  });

  it('creates the Event, its schedule-wired primary Channel and every mapped incentive', async () => {
    const base = 200;
    const slug = 'cc-creates';
    await runImport(exportWith(fixture(base), slug), { slug }, { apply: true });

    const event = await prisma.event.findUniqueOrThrow({ where: { slug } });
    expect(event.name).toBe('ESA Winter 2027');
    expect(event.is_active).toBe(false);

    const channel = await prisma.channel.findFirstOrThrow({
      where: { event_id: event.id, schedule_slug: 'cc-creates' },
    });
    expect(channel.schedule_stream_id).toBe(3);
    expect(event.primary_channel_id).toBe(channel.id);

    const target = await prisma.fundTarget.findUniqueOrThrow({
      where: { external_id: incentiveExternalId(base + 1) },
    });
    expect(target).toMatchObject({
      event_id: event.id,
      channel_id: null,
      title: 'New capture card',
      target_cents: 50_000,
      is_active: false,
    });

    const poll = await prisma.poll.findUniqueOrThrow({
      where: { external_id: incentiveExternalId(base + 2) },
    });
    expect(poll).toMatchObject({
      event_id: event.id,
      allow_custom_entries: false,
      is_active: false,
    });
    const labels = (
      await prisma.pollOption.findMany({ where: { poll_id: poll.id }, select: { label: true } })
    ).map((o) => o.label);
    expect(labels.sort()).toEqual(['Badeline', 'Madeline', 'Theo']);

    const openPoll = await prisma.poll.findUniqueOrThrow({
      where: { external_id: incentiveExternalId(base + 3) },
    });
    expect(openPoll).toMatchObject({ allow_custom_entries: true, max_entry_chars: 24 });

    const reward = await prisma.reward.findUniqueOrThrow({
      where: { external_id: incentiveExternalId(base + 4) },
    });
    expect(reward).toMatchObject({
      event_id: event.id,
      type: 'CUSTOM',
      custom_type_label: 'Naming',
      cost_cents: 2_500,
      is_active: false,
    });
  });

  it('is idempotent, then updates changed source fields and leaves hand-made rows alone', async () => {
    const base = 300;
    const slug = 'cc-updates';
    const input = exportWith(fixture(base), slug);
    await runImport(input, { slug }, { apply: true });

    // A hand-made goal with the same title as an imported one.
    const event = await prisma.event.findUniqueOrThrow({ where: { slug } });
    const handmade = await prisma.fundTarget.create({
      data: {
        title: 'New capture card',
        target_cents: 1,
        event_id: event.id,
        channel_id: null,
      },
    });

    const again = await runImport(input, { slug }, { apply: true });
    expect(again.counts).toMatchObject({
      create: 0,
      update: 0,
      unchanged: 4,
      skip: 1,
      notImported: 1,
    });

    // The source changed: title, target and one new bid-war option.
    const changed = exportWith(
      fixture(base).map((p) =>
        p.id === base + 1
          ? { ...p, name: 'Capture card + mic', suggestedAmount: 750 }
          : p.id === base + 2
            ? { ...p, options: ['Madeline', 'Theo', 'Badeline', 'Granny'] }
            : p,
      ),
      slug,
    );
    const report = await runImport(changed, { slug }, { apply: true });
    expect(report.counts).toMatchObject({ create: 0, update: 2, unchanged: 2 });

    const target = await prisma.fundTarget.findUniqueOrThrow({
      where: { external_id: incentiveExternalId(base + 1) },
    });
    expect(target).toMatchObject({ title: 'Capture card + mic', target_cents: 75_000 });

    const poll = await prisma.poll.findUniqueOrThrow({
      where: { external_id: incentiveExternalId(base + 2) },
    });
    const labels = (
      await prisma.pollOption.findMany({ where: { poll_id: poll.id }, select: { label: true } })
    ).map((o) => o.label);
    expect(labels.sort()).toEqual(['Badeline', 'Granny', 'Madeline', 'Theo']);

    // The hand-made row is never touched, even with a colliding title.
    const untouched = await prisma.fundTarget.findUniqueOrThrow({ where: { id: handmade.id } });
    expect(untouched).toMatchObject({ target_cents: 1, external_id: null });
  });

  it('accounts for every proposal: mapped, or skipped with a reason', async () => {
    const slug = 'cc-accounting';
    const rows = fixture(400);
    const report = await runImport(exportWith(rows, slug), { slug }, { apply: true });
    const incentiveLines = report.lines.filter((l) => l.kind !== 'EVENT' && l.kind !== 'CHANNEL');
    expect(incentiveLines).toHaveLength(rows.length);
    expect(report.counts).toMatchObject({
      create: 4,
      update: 0,
      unchanged: 0,
      skip: 1,
      notImported: 1,
    });
    const skipped = incentiveLines.find((l) => l.action === 'SKIP' && l.kind === 'PROPOSAL');
    expect(skipped?.detail).toContain('goal without a suggested amount');
  });

  it('imports wider statuses when asked to (--statuses)', async () => {
    const base = 500;
    const slug = 'cc-widened';
    const rows = [
      ...fixture(base),
      proposal({
        id: base + 7,
        type: 'goal',
        name: 'Uncurated goal',
        suggestedAmount: 100,
        status: 'proposed',
      }),
    ];
    const narrow = await runImport(exportWith(rows, slug), { slug }, { apply: true });
    expect(narrow.counts).toMatchObject({ create: 4, skip: 1, notImported: 2 });

    const widened = await runImport(
      exportWith(rows, slug),
      { slug, statuses: [...DEFAULT_STATUSES, 'proposed'] },
      { apply: true },
    );
    expect(widened.counts).toMatchObject({ create: 1, unchanged: 4, skip: 1, notImported: 1 });

    const target = await prisma.fundTarget.findUniqueOrThrow({
      where: { external_id: incentiveExternalId(base + 7) },
    });
    expect(target).toMatchObject({
      title: 'Uncurated goal',
      target_cents: 10_000,
      is_active: false,
    });
  });

  it('ignores stray spaces and repeats in titles and option labels on re-import', async () => {
    const id = 601;
    const slug = 'cc-spaces';
    const input = exportWith(
      [
        proposal({
          id,
          type: 'bidwar',
          name: ' Pick a name ',
          options: ['Madeline ', 'Madeline', ' ', 'Theo'],
        }),
      ],
      slug,
    );
    await runImport(input, { slug }, { apply: true });
    const again = await runImport(input, { slug }, { apply: true });
    expect(again.counts).toMatchObject({ create: 0, update: 0, unchanged: 1 });

    const poll = await prisma.poll.findUniqueOrThrow({
      where: { external_id: incentiveExternalId(id) },
      include: { options: true },
    });
    expect(poll.title).toBe('Pick a name');
    expect(poll.options.map((o) => o.label).sort()).toEqual(['Madeline', 'Theo']);
  });

  it('skips a proposal that changed type instead of importing it twice', async () => {
    const id = 701;
    const external_id = incentiveExternalId(id);
    const slug = 'cc-type-change';
    const goal = proposal({ id, type: 'goal', name: 'Was a goal', suggestedAmount: 50 });
    await runImport(exportWith([goal], slug), { slug }, { apply: true });

    const bidwar = { ...goal, type: 'bidwar', options: ['A', 'B'] };
    const report = await runImport(exportWith([bidwar], slug), { slug }, { apply: true });
    expect(report.counts).toMatchObject({ create: 0, update: 0, unchanged: 0, skip: 1 });
    expect(report.lines.at(-1)).toMatchObject({ action: 'SKIP', kind: 'PROPOSAL' });
    expect(report.lines.at(-1)!.detail).toContain('already imported as TARGET');
    expect(await prisma.poll.findUnique({ where: { external_id } })).toBeNull();
    expect(await prisma.fundTarget.findUnique({ where: { external_id } })).not.toBeNull();
  });

  it('reports conflicts before writing, in the dry run and with --apply', async () => {
    const slug = 'cc-conflict-source';
    const input = exportWith(fixture(800), slug);
    await runImport(input, { slug }, { apply: true });

    for (const apply of [false, true]) {
      // Same Channel name on a new Event.
      await expect(
        runImport(exportWith(fixture(900), slug), { slug: 'cc-conflict-new' }, { apply }),
      ).rejects.toThrow(/Channel name .* is already used on Event cc-conflict-source/);
      // Incentives already stamped on the other Event.
      await expect(
        runImport(input, { slug: 'cc-conflict-new', channelName: 'cc conflict new' }, { apply }),
      ).rejects.toThrow(/exists on another Event/);
      expect(await prisma.event.findUnique({ where: { slug: 'cc-conflict-new' } })).toBeNull();
    }
  });
});

describe('import:crew-corner CLI', () => {
  it('queues webhook messages without delivering them', async () => {
    const slug = 'cc-cli-webhooks';
    const input = exportWith(fixture(1000), slug);
    const server = http.createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(input));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cc-import-cli-'));
    const tokenFile = path.join(dir, 'token.txt');
    writeFileSync(tokenFile, 'test-token');
    const destination = await prisma.webhookDestination.create({
      data: {
        url: `${baseUrl}/hook`,
        secret: 'cc-cli-secret',
        event_types: JSON.stringify(['incentive.created']),
      },
    });
    try {
      const serverDir = path.resolve(import.meta.dirname, '../..');
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          ...['--import', 'tsx', 'scripts/crew-corner-import-cli.ts', '--event', slug],
          ...['--token-file', tokenFile, '--base-url', baseUrl, '--apply'],
        ],
        { cwd: serverDir, env: { ...process.env, NODE_ENV: 'development' } },
      );
      expect(stdout).toContain('Incentives: 4 create');

      const deliveries = await prisma.webhookDelivery.findMany({
        where: { destination_id: destination.id },
      });
      expect(deliveries).toHaveLength(4);
      expect(deliveries.map((d) => [d.status, d.attempts])).toEqual(Array(4).fill(['PENDING', 0]));
    } finally {
      await prisma.webhookDelivery.deleteMany({ where: { destination_id: destination.id } });
      await prisma.webhookDestination.delete({ where: { id: destination.id } });
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
