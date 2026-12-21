-- Insert the `event-total` feature flag row (disabled by default) so it shows
-- up as toggleable in the admin UI. Disabled keeps the donor site free of
-- totals (#148); enabled shows the Event's money raised on its donation page.
-- A missing row already resolves to disabled via isFeatureFlagEnabled(), so
-- this is purely for visibility — idempotent via ON CONFLICT DO NOTHING (name
-- is unique).
INSERT INTO "FeatureFlag" ("id", "name", "description", "is_enabled", "created_at", "updated_at")
VALUES (
  'eventtotalflag000000001',
  'event-total',
  'The Event''s money raised so far on its donation page. Off keeps the donor site free of totals; the stream overlay remains the public fundraising display.',
  false,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("name") DO NOTHING;
