import prisma from '../lib/prisma.js';
import { BROADCAST_LEVELS } from '@dono/shared';

/**
 * The site-wide broadcast banner singleton (#61, #98): at most one row, shared
 * by the seed, the admin routes and the public read. Clearing is a soft clear
 * (`is_active: false`) that keeps the row, so the last message can be
 * re-posted without re-typing it.
 */

/** Mirrors the admin banner form's maxLength (#98). */
const BANNER_MESSAGE_MAX = 500;

/** Invalid input to `setBanner`; routes map this to HTTP 400. */
export class BannerInputError extends Error {}

/** The singleton row, or null when none exists. */
export async function getBanner() {
  return prisma.broadcast.findFirst();
}

/** The row only when it is active and has a message (the public gate). */
export async function getActiveBanner() {
  const row = await prisma.broadcast.findFirst();
  return row && row.is_active && row.message ? row : null;
}

/**
 * Upsert the singleton banner and activate it. Validates: a non-empty trimmed
 * message, at most BANNER_MESSAGE_MAX characters, and a level in
 * INFO/WARNING/CRITICAL or null. `updatedBy` is the acting operator (#99).
 */
export async function setBanner(
  input: { message: string; level?: string | null },
  updatedBy: string,
) {
  const trimmed = input.message.trim();
  if (!trimmed) {
    throw new BannerInputError('message must not be empty');
  }
  if (trimmed.length > BANNER_MESSAGE_MAX) {
    throw new BannerInputError(`message must be at most ${BANNER_MESSAGE_MAX} characters`);
  }
  const level = input.level ?? null;
  if (level !== null && !BROADCAST_LEVELS.some((l) => l === level)) {
    throw new BannerInputError('level must be one of INFO, WARNING, CRITICAL, or null');
  }
  const existing = await prisma.broadcast.findFirst();
  return prisma.broadcast.upsert({
    where: { id: existing?.id || 'default' },
    create: { id: 'default', message: trimmed, level, is_active: true, updated_by: updatedBy },
    update: {
      message: trimmed,
      level,
      is_active: true,
      updated_by: updatedBy,
      updated_at: new Date(),
    },
  });
}

/**
 * Soft clear: deactivate the row and keep it (message retained for easy
 * re-posting). A no-op when no row exists. `updatedBy` is the acting
 * operator (#99).
 */
export async function clearBanner(updatedBy: string): Promise<void> {
  await prisma.broadcast.updateMany({ data: { is_active: false, updated_by: updatedBy } });
}
