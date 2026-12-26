/**
 * Operator state that must survive a demo reset.
 *
 * `scripts/reset-demo.sh` destroys the whole data volume (`docker compose down
 * -v`) and re-seeds the demo fixture data. That is right for demo data, but
 * four kinds of state are NOT demo data and used to vanish with it every
 * night:
 *
 * - feature-flag toggles (`ensureDefaultFeatureFlags` preserves them across a
 *   re-seed, but `down -v` drops the rows themselves),
 * - donor accounts no seed created — real testers and staff (the feedback
 *   agent donor is one) with their roles, wallet credit and login tokens,
 * - the feedback queue: the rows and the screenshot/DOM-snapshot files under
 *   FEEDBACK_DIR (the files ride alongside this JSON as a tarball; the shell
 *   side of the reset moves both),
 * - Service tokens (ADR-0016): the credentials staging scripts and timers hold,
 *   which would otherwise answer 401 after every reset.
 *
 * `exportDemoState()` snapshots those four collections; `importDemoState()`
 * re-creates them after the re-seed. The reset script drives both through
 * `server/scripts/preserve-demo-state.ts`.
 *
 * What deliberately does NOT survive a reset: demo fixture donors (the seed
 * recreates them fresh and must keep winning), simulator donors
 * (`sim-*@demo.test` — synthetic traffic that would accumulate forever) and
 * all activity rows (donations, claims, votes, pledges): a reset is still a
 * reset.
 */

import type { Prisma } from '@prisma/client';
import prisma from '../lib/prisma.js';
import { invalidateFlagCache } from './featureFlags.js';

export const PRESERVED_STATE_VERSION = 1;

/** Feature-flag toggle; `name` is the upsert key on restore. */
export interface PreservedFlag {
  name: string;
  description: string | null;
  is_enabled: boolean;
}

/** A donor row verbatim (dates as ISO strings); `email` is the restore key. */
export interface PreservedDonor {
  id: string;
  email: string;
  total_donated: number;
  balance_remaining: number;
  balance_held_cents: number;
  magic_token: string | null;
  token_expires_at: string | null;
  role: string;
  email_verified: boolean;
  is_frozen: boolean;
  created_at: string;
}

/**
 * A feedback row verbatim, plus the sender's email. The row's `sender_id` is a
 * foreign key into Donor: the seed re-creates demo donors with fresh ids, so
 * the restore remaps the sender through the email instead of trusting the
 * snapshot id (a dangling id would violate the foreign key).
 */
export interface PreservedFeedback {
  id: string;
  sender_email: string | null;
  message: string;
  page_url: string;
  route: string;
  viewport: string;
  scroll_y: number;
  user_agent: string;
  screenshot_path: string | null;
  snapshot_path: string | null;
  diagnostics: string | null;
  status: string;
  resolution_note: string;
  resolution_pr: string;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

/** A Service token row verbatim. Carries the stored hash; the secret is never in the database. */
export interface PreservedServiceToken {
  id: string;
  name: string;
  token_hash: string;
  scopes: string;
  expires_at: string | null;
  created_by: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
}

export interface PreservedDemoState {
  version: typeof PRESERVED_STATE_VERSION;
  exported_at: string;
  feature_flags: PreservedFlag[];
  donors: PreservedDonor[];
  feedback: PreservedFeedback[];
  /** Absent in snapshots taken before Service tokens were preserved. */
  service_tokens?: PreservedServiceToken[];
}

export interface ImportSummary {
  flags: number;
  donors_restored: number;
  donors_skipped: number;
  feedback_restored: number;
  service_tokens_restored: number;
  service_tokens_skipped: number;
}

/**
 * Simulator donors are synthetic traffic (`sim-<runId>+<donorRef>@demo.test`,
 * see `server/scripts/simulator/executor.ts`). They are demo data, not users:
 * preserving them would pile every run's donor pool on top of the last.
 */
export function isSimulatorDonorEmail(email: string): boolean {
  return /^sim-.*@demo\.test$/i.test(email.trim());
}

/** Email of the out-of-band ADMIN donor agents use to read the feedback queue. */
export const FEEDBACK_AGENT_EMAIL = 'feedback-agent@localhost';

/**
 * Re-create or re-token the out-of-band feedback agent donor. No seed creates
 * it, and the operator distributes its magic token to agents (and holds it in
 * the reset service environment as DONO_FEEDBACK_AGENT_TOKEN); this pins the
 * row to exactly that token rather than minting one no agent can know. Without
 * a preserved snapshot the reset would otherwise leave agents guessing; the
 * donor itself is restored by `importDemoState` once it exists in a snapshot.
 */
export async function pinAgentDonor(token: string | undefined): Promise<void> {
  if (!token) throw new Error('DONO_FEEDBACK_AGENT_TOKEN is not set');
  await prisma.donor.upsert({
    where: { email: FEEDBACK_AGENT_EMAIL },
    update: { role: 'ADMIN', email_verified: true, magic_token: token, is_frozen: false },
    create: {
      email: FEEDBACK_AGENT_EMAIL,
      role: 'ADMIN',
      email_verified: true,
      magic_token: token,
    },
  });
}

/** Snapshot the preservable state of the live database. */
export async function exportDemoState(): Promise<PreservedDemoState> {
  const flags = await prisma.featureFlag.findMany({ orderBy: { name: 'asc' } });
  const donors = await prisma.donor.findMany({ orderBy: { created_at: 'asc' } });
  const feedback = await prisma.feedback.findMany({
    include: { sender: { select: { email: true } } },
    orderBy: { created_at: 'asc' },
  });
  const serviceTokens = await prisma.serviceToken.findMany({ orderBy: { created_at: 'asc' } });
  return {
    version: PRESERVED_STATE_VERSION,
    exported_at: new Date().toISOString(),
    feature_flags: flags.map((flag) => ({
      name: flag.name,
      description: flag.description,
      is_enabled: flag.is_enabled,
    })),
    donors: donors
      .filter((donor) => !isSimulatorDonorEmail(donor.email))
      .map((donor) => ({
        id: donor.id,
        email: donor.email,
        total_donated: donor.total_donated,
        balance_remaining: donor.balance_remaining,
        balance_held_cents: donor.balance_held_cents,
        magic_token: donor.magic_token,
        token_expires_at: donor.token_expires_at?.toISOString() ?? null,
        role: donor.role,
        email_verified: donor.email_verified,
        is_frozen: donor.is_frozen,
        created_at: donor.created_at.toISOString(),
      })),
    feedback: feedback.map((row) => ({
      id: row.id,
      sender_email: row.sender?.email ?? null,
      message: row.message,
      page_url: row.page_url,
      route: row.route,
      viewport: row.viewport,
      scroll_y: row.scroll_y,
      user_agent: row.user_agent,
      screenshot_path: row.screenshot_path,
      snapshot_path: row.snapshot_path,
      diagnostics: row.diagnostics,
      status: row.status,
      resolution_note: row.resolution_note,
      resolution_pr: row.resolution_pr,
      resolved_by: row.resolved_by,
      resolved_at: row.resolved_at?.toISOString() ?? null,
      created_at: row.created_at.toISOString(),
    })),
    service_tokens: serviceTokens.map((token) => ({
      id: token.id,
      name: token.name,
      token_hash: token.token_hash,
      scopes: token.scopes,
      expires_at: token.expires_at?.toISOString() ?? null,
      created_by: token.created_by,
      created_at: token.created_at.toISOString(),
      last_used_at: token.last_used_at?.toISOString() ?? null,
      revoked_at: token.revoked_at?.toISOString() ?? null,
      revoked_by: token.revoked_by,
    })),
  };
}

function assertPreservedDemoState(state: unknown): PreservedDemoState {
  const candidate = state as PreservedDemoState | null;
  if (!candidate || candidate.version !== PRESERVED_STATE_VERSION) {
    throw new Error(
      `unsupported preserved-state version: ${(candidate as { version?: unknown } | null)?.version ?? '(none)'}`,
    );
  }
  if (
    !Array.isArray(candidate.feature_flags) ||
    !Array.isArray(candidate.donors) ||
    !Array.isArray(candidate.feedback) ||
    (candidate.service_tokens !== undefined && !Array.isArray(candidate.service_tokens))
  ) {
    throw new Error(
      'preserved state has missing or invalid feature_flags/donors/feedback/service_tokens lists',
    );
  }
  return candidate;
}

/**
 * Re-create a snapshot's preserved state in the freshly seeded database.
 * Idempotent and atomic: the whole restore is one transaction (a failed run
 * leaves nothing half-restored and can simply be re-run), and a second run
 * over the same snapshot changes nothing.
 *
 * Restore keys and precedence:
 * - feature flags: `name`. The snapshot's toggle wins, including over the
 *   reset script's demo default of enabling `feedback`; a flag the snapshot
 *   does not know (added by code after it was taken) keeps its seeded state.
 * - donors: `email`. Only missing donors are created, with their original id
 *   (feedback rows link to it), so whatever the seed re-created — demo
 *   fixtures, the dev accounts — keeps its fresh demo state, and whatever the
 *   reset script stamped afterwards (e.g. the feedback agent's env-pinned
 *   token) keeps that. Simulator donors are never restored.
 * - feedback: `id`, upserted with the sender remapped by email (see
 *   PreservedFeedback). Rows are never deleted in normal operation, so
 *   restoring one that already exists just rewrites the same values.
 * - Service tokens: `id` and the unique `name`. Only missing tokens are created,
 *   so a token rotated or revoked since the snapshot is never rolled back.
 */
export async function importDemoState(state: unknown): Promise<ImportSummary> {
  const snapshot = assertPreservedDemoState(state);
  const summary = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    for (const flag of snapshot.feature_flags) {
      await tx.featureFlag.upsert({
        where: { name: flag.name },
        update: { is_enabled: flag.is_enabled },
        create: { name: flag.name, description: flag.description, is_enabled: flag.is_enabled },
      });
    }

    const donorIdByEmail = new Map<string, string>(
      (await tx.donor.findMany({ select: { id: true, email: true } })).map((donor) => [
        donor.email,
        donor.id,
      ]),
    );
    let donorsRestored = 0;
    let donorsSkipped = 0;
    for (const donor of snapshot.donors) {
      if (isSimulatorDonorEmail(donor.email) || donorIdByEmail.has(donor.email)) {
        donorsSkipped += 1;
        continue;
      }
      await tx.donor.create({
        data: {
          id: donor.id,
          email: donor.email,
          total_donated: donor.total_donated,
          // A hold backs one PendingPledge (the money sits in
          // balance_held_cents until the pledge settles), and pledges are
          // exactly the activity a reset wipes. Restoring the hold verbatim
          // would strand the credit with no pledge left to release it, so
          // held money returns to the available Wallet.
          balance_remaining: donor.balance_remaining + donor.balance_held_cents,
          balance_held_cents: 0,
          magic_token: donor.magic_token,
          token_expires_at: donor.token_expires_at ? new Date(donor.token_expires_at) : null,
          role: donor.role,
          email_verified: donor.email_verified,
          is_frozen: donor.is_frozen,
          created_at: new Date(donor.created_at),
        },
      });
      donorIdByEmail.set(donor.email, donor.id);
      donorsRestored += 1;
    }

    let feedbackRestored = 0;
    for (const row of snapshot.feedback) {
      const sender_id = row.sender_email ? (donorIdByEmail.get(row.sender_email) ?? null) : null;
      const data = {
        sender_id,
        message: row.message,
        page_url: row.page_url,
        route: row.route,
        viewport: row.viewport,
        scroll_y: row.scroll_y,
        user_agent: row.user_agent,
        screenshot_path: row.screenshot_path,
        snapshot_path: row.snapshot_path,
        diagnostics: row.diagnostics,
        status: row.status,
        resolution_note: row.resolution_note,
        resolution_pr: row.resolution_pr,
        resolved_by: row.resolved_by,
        resolved_at: row.resolved_at ? new Date(row.resolved_at) : null,
      };
      await tx.feedback.upsert({
        where: { id: row.id },
        update: data,
        create: { id: row.id, ...data, created_at: new Date(row.created_at) },
      });
      feedbackRestored += 1;
    }

    const serviceTokens = snapshot.service_tokens ?? [];
    let serviceTokensRestored = 0;
    for (const token of serviceTokens) {
      const existing = await tx.serviceToken.findFirst({
        where: { OR: [{ id: token.id }, { name: token.name }] },
        select: { id: true },
      });
      if (existing) continue;
      await tx.serviceToken.create({
        data: {
          id: token.id,
          name: token.name,
          token_hash: token.token_hash,
          scopes: token.scopes,
          expires_at: token.expires_at ? new Date(token.expires_at) : null,
          created_by: token.created_by,
          created_at: new Date(token.created_at),
          last_used_at: token.last_used_at ? new Date(token.last_used_at) : null,
          revoked_at: token.revoked_at ? new Date(token.revoked_at) : null,
          revoked_by: token.revoked_by,
        },
      });
      serviceTokensRestored += 1;
    }

    return {
      flags: snapshot.feature_flags.length,
      donors_restored: donorsRestored,
      donors_skipped: donorsSkipped,
      feedback_restored: feedbackRestored,
      service_tokens_restored: serviceTokensRestored,
      service_tokens_skipped: serviceTokens.length - serviceTokensRestored,
    };
  });
  // The restore runs in its own process, but tests and callers sharing this
  // module's in-process flag cache must not keep reading pre-restore rows.
  invalidateFlagCache();
  return summary;
}
