-- Insert the `auto-approve-custom-entries` feature flag row, enabled by default:
-- this flag's row state carries its default, because a missing row reads as
-- disabled via isFeatureFlagEnabled(). On keeps each poll's own `auto_approve`
-- write-in setting (the behaviour since funded write-ins shipped); off is a
-- site-wide kill switch that sends every write-in to moderator review.
-- Idempotent via INSERT OR IGNORE (name is unique). Timestamps use Prisma's
-- SQLite integer milliseconds (see 20260929010000_normalize_seeded_timestamps).
INSERT OR IGNORE INTO "FeatureFlag" ("id", "name", "description", "is_enabled", "created_at", "updated_at")
VALUES (
  '00000000-0000-4000-8000-000000000004',
  'auto-approve-custom-entries',
  'Automatic approval of funded custom poll options (write-ins) at pledge time, subject to the poll''s own "auto-approve write-ins" setting. Off sends every write-in to moderator review, whatever the poll setting says; a rejected write-in''s money becomes credit for other polls. Turning it back on restores each poll''s own setting.',
  true,
  CAST(strftime('%s','now') AS INTEGER) * 1000,
  CAST(strftime('%s','now') AS INTEGER) * 1000
);
