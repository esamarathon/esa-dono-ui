-- Insert the `auto-goal-fallback` feature flag row, enabled by default: this
-- flag's row state carries its default, because a missing row reads as
-- disabled via isFeatureFlagEnabled(). Off gates exactly the step past the
-- Default goal lists — the closest-to-completion fallback (#161). Idempotent
-- via ON CONFLICT DO NOTHING (name is unique).
INSERT INTO "FeatureFlag" ("id", "name", "description", "is_enabled", "created_at", "updated_at")
VALUES (
  '00000000-0000-4000-8000-000000000003',
  'auto-goal-fallback',
  'Automatic goal fallback past the Default goal lists: goal-Pool money continues to the eligible goal closest to completion, own Channel goals first, then shared goals. Off leaves that money Unused pool money for a moderator to assign.',
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("name") DO NOTHING;
