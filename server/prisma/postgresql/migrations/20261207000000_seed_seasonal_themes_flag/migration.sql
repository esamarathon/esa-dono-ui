-- Insert the `seasonal-themes` feature flag row (disabled by default) so it
-- shows up as toggleable in the admin UI. Disabled keeps the site on the base
-- theme (the seasonal Winter/Summer overlay, #324). A missing row already
-- resolves to disabled via isFeatureFlagEnabled(), so this is purely for
-- visibility — idempotent via ON CONFLICT DO NOTHING (name is unique).
INSERT INTO "FeatureFlag" ("id", "name", "description", "is_enabled", "created_at", "updated_at")
VALUES (
  'seasonalthemesflag00001',
  'seasonal-themes',
  'Winter/Summer seasonal theme overlay on top of the light/dark mode. Visitors can opt out locally; disabling this flag turns seasonal theming off site-wide.',
  false,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("name") DO NOTHING;
