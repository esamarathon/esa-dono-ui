-- Insert the `auto-goal-fallback` feature flag row, enabled by default: this
-- flag's row state carries its default, because a missing row reads as
-- disabled via isFeatureFlagEnabled(). Off gates exactly the step past the
-- Default goal lists — the closest-to-completion fallback (#161). Idempotent
-- via INSERT OR IGNORE (name is unique). Timestamps use Prisma's SQLite
-- integer milliseconds (see 20260929010000_normalize_seeded_timestamps).
INSERT OR IGNORE INTO "FeatureFlag" ("id", "name", "description", "is_enabled", "created_at", "updated_at")
VALUES (
  '00000000-0000-4000-8000-000000000003',
  'auto-goal-fallback',
  'Automatic goal fallback past the Default goal lists: goal-Pool money continues to the eligible goal closest to completion, own Channel goals first, then shared goals. Off leaves that money Unused pool money for a moderator to assign.',
  true,
  CAST(strftime('%s','now') AS INTEGER) * 1000,
  CAST(strftime('%s','now') AS INTEGER) * 1000
);
