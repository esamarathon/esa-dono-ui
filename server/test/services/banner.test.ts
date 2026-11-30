import { afterAll, beforeEach, expect, it } from 'vitest';
import prisma from '../../lib/prisma.js';
import {
  BannerInputError,
  clearBanner,
  getActiveBanner,
  getBanner,
  setBanner,
} from '../../services/banner.js';

beforeEach(async () => {
  await prisma.broadcast.deleteMany();
});

afterAll(async () => {
  await prisma.broadcast.deleteMany();
  await prisma.$disconnect();
});

it('a second setBanner updates the same singleton row (row count stays 1)', async () => {
  await setBanner({ message: 'first', level: 'INFO' });
  await setBanner({ message: 'second', level: null });

  const rows = await prisma.broadcast.findMany();
  expect(rows).toHaveLength(1);
  expect(rows[0]!).toMatchObject({ message: 'second', level: null, is_active: true });
});

it('clearBanner soft-clears: the message is kept on an inactive row for re-posting', async () => {
  await setBanner({ message: 'keep me', level: 'WARNING' });
  await clearBanner();

  expect(await getActiveBanner()).toBeNull();
  expect(await getBanner()).toMatchObject({
    message: 'keep me',
    level: 'WARNING',
    is_active: false,
  });
});

it('getActiveBanner returns the row only when it is active and has a message', async () => {
  await setBanner({ message: 'live', level: null });
  expect(await getActiveBanner()).toMatchObject({ message: 'live' });

  await prisma.broadcast.updateMany({ data: { message: '' } });
  expect(await getActiveBanner()).toBeNull();
});

it('clearBanner is a no-op when no row exists', async () => {
  await clearBanner();
  expect(await getBanner()).toBeNull();
});

it.each([
  { message: '   ', level: null },
  { message: 'x'.repeat(501), level: null },
  { message: 'fine', level: 'URGENT' },
])('setBanner rejects invalid input %#', async (input) => {
  await expect(setBanner(input)).rejects.toBeInstanceOf(BannerInputError);
});

it('setBanner accepts a message of exactly the max length', async () => {
  await setBanner({ message: 'x'.repeat(500), level: null });
  expect((await getBanner())?.message).toHaveLength(500);
});
