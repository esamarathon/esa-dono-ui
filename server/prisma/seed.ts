/**
 * Prisma seed script for development.
 *
 * Creates persistent moderator and admin accounts that survive restarts,
 * installs the default feature flags (disabled; existing toggles preserved),
 * and — only on explicit opt-in outside production (see
 * `lib/seedKeyBanner.ts`) — a banner displaying the moderator key for easy
 * access.
 *
 * Run via: `npx prisma db seed` (from server/ directory)
 */

// Load environment variables from the root directory
import { config as loadEnv } from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envPath = resolve(__dirname, '../../.env');

loadEnv({ path: envPath });

import prisma from '../lib/prisma.js';
import { availableSlugFrom } from '../lib/slugs.js';
import { assertCanActivateEvent } from '../services/events.js';
import { ensureDefaultFeatureFlags } from '../services/featureFlags.js';
import { shouldWriteKeyBanner } from '../lib/seedKeyBanner.js';

const DEV_MODERATOR_EMAIL = 'moderator@localhost';
const DEV_ADMIN_EMAIL = 'admin@localhost';

// Read MODERATOR_API_KEY and ADMIN_API_KEY from env, or use defaults
const MODERATOR_API_KEY = process.env.MODERATOR_API_KEY || 'dev-moderator-key';
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || 'dev-admin-key';

async function main() {
  console.log('🌱 Starting seed...');

  // Create or update moderator account
  const moderator = await prisma.donor.upsert({
    where: { email: DEV_MODERATOR_EMAIL },
    update: {
      role: 'MODERATOR',
      email_verified: true,
    },
    create: {
      email: DEV_MODERATOR_EMAIL,
      role: 'MODERATOR',
      email_verified: true,
      total_donated: 0,
      balance_remaining: 0,
    },
  });
  console.log(`✓ Moderator account: ${moderator.email} (ID: ${moderator.id})`);

  // Create or update admin account
  const admin = await prisma.donor.upsert({
    where: { email: DEV_ADMIN_EMAIL },
    update: {
      role: 'ADMIN',
      email_verified: true,
    },
    create: {
      email: DEV_ADMIN_EMAIL,
      role: 'ADMIN',
      email_verified: true,
      total_donated: 0,
      balance_remaining: 0,
    },
  });
  console.log(`✓ Admin account: ${admin.email} (ID: ${admin.id})`);

  // Create or update banner showing moderator and admin keys.
  // Written only when shouldWriteKeyBanner() passes (#92): the banner is a
  // public Broadcast row, so the raw keys must never land in it by accident.
  //
  // IMPORTANT: the /moderate and /admin login forms take the RAW key and
  // prepend "key_mod_"/"key_admin_" themselves (see client/src/api/moderator.ts
  // and client/src/api/admin.ts) before sending it as an Authorization Bearer
  // credential. The banner must show the raw value, not the prefixed one —
  // pasting an already-prefixed value into the login box double-prefixes it
  // and the key is silently rejected (403).
  //
  // The banner now renders line breaks (whitespace-pre-line, commit d06f486)
  // instead of squashing everything onto one line, so use real newlines here
  // for readability rather than cramming both keys onto a single '|'-joined line.
  const writeKeyBanner = shouldWriteKeyBanner(process.env);
  if (writeKeyBanner) {
    const existingBanner = await prisma.broadcast.findFirst();
    const bannerMessage = [
      `🔑 Moderator login: go to /moderate and paste this key: ${MODERATOR_API_KEY}`,
      `🔑 Admin login: go to /admin and paste this key: ${ADMIN_API_KEY}`,
    ].join('\n');

    if (existingBanner) {
      await prisma.broadcast.update({
        where: { id: existingBanner.id },
        data: {
          message: bannerMessage,
          level: 'INFO',
          is_active: true,
        },
      });
    } else {
      await prisma.broadcast.create({
        data: {
          message: bannerMessage,
          level: 'INFO',
          is_active: true,
        },
      });
    }
    console.log(`✓ Banner created/updated with moderator and admin keys`);
  } else {
    console.log(
      '⏭ API-key banner skipped: needs SEED_KEY_BANNER=true and a non-production NODE_ENV (keys are only printed below).',
    );
  }

  // Install the default feature flags so they are visible and toggleable in
  // the admin UI. Idempotent: existing toggles are preserved on re-seed.
  await ensureDefaultFeatureFlags();
  console.log(
    `✓ Default feature flags installed (SEED_FLAG_* initial states; toggles preserved on re-seed)`,
  );

  const { event, channel } = await ensureActiveEvent();
  console.log(
    `✓ Event "${event.name}" (${event.slug}) is active; primary channel "${channel.name}" (${channel.slug})`,
  );

  console.log('✅ Seed completed successfully!');
  console.log('');
  console.log('📝 Dev accounts:');
  console.log(`   Moderator: ${DEV_MODERATOR_EMAIL} (role: MODERATOR)`);
  console.log(`   Admin:     ${DEV_ADMIN_EMAIL} (role: ADMIN)`);
  console.log('');
  // Print the raw keys only to a person at a terminal: under systemd (the nightly
  // staging reset) stdout goes to the journal, which must not hold secrets.
  const showKey = (key: string) => (process.stdout.isTTY ? key : `${key.slice(0, 4)}…`);
  console.log('🔑 Raw keys (paste these directly into the /moderate and /admin login boxes):');
  console.log(`   Moderator: ${showKey(MODERATOR_API_KEY)}`);
  console.log(`   Admin:     ${showKey(ADMIN_API_KEY)}`);
  if (!process.stdout.isTTY) console.log('   (masked: not a terminal)');
  console.log('');
  console.log(
    '   (For a direct API call instead, prefix them: Authorization: Bearer key_mod_<key> / key_admin_<key>)',
  );
  console.log('');
  if (writeKeyBanner) {
    console.log('✨ Banner displayed at the top of the app showing these raw keys.');
  }
}

/**
 * PRD-0002 §S9: the dev/staging stack always has one active Event with an active
 * primary Channel, so donations route without extra setup. Idempotent, and safe
 * after seed-dev.sh has already created channels: it reuses the first Event (the
 * migration creates one) and its earliest active Channel, or creates "Main Channel".
 */
async function ensureActiveEvent() {
  return prisma.$transaction(async (tx) => {
    const event =
      (await tx.event.findFirst({ orderBy: { created_at: 'asc' } })) ??
      (await tx.event.create({
        data: {
          name: 'Default Event',
          slug: await availableSlugFrom(tx, 'Default Event', 'event'),
        },
      }));
    const channel =
      (event.primary_channel_id
        ? await tx.channel.findFirst({ where: { id: event.primary_channel_id, is_active: true } })
        : null) ??
      (await tx.channel.findFirst({
        where: { event_id: event.id, is_active: true },
        orderBy: { created_at: 'asc' },
      })) ??
      (await tx.channel.create({
        data: {
          name: 'Main Channel',
          slug: await availableSlugFrom(tx, 'Main Channel', 'channel'),
          event_id: event.id,
        },
      }));
    await tx.event.update({ where: { id: event.id }, data: { primary_channel_id: channel.id } });
    await assertCanActivateEvent(tx, event.id);
    const active = await tx.event.update({ where: { id: event.id }, data: { is_active: true } });
    return { event: active, channel };
  });
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
