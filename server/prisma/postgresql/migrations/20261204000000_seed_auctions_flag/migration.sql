-- Insert the `auctions` feature flag row (disabled by default) so it shows
-- up as toggleable in the admin UI. A missing row already resolves to
-- disabled via isFeatureFlagEnabled(), so this is purely for visibility —
-- idempotent via ON CONFLICT DO NOTHING (name is unique).
INSERT INTO "FeatureFlag" ("id", "name", "description", "is_enabled", "created_at", "updated_at")
VALUES (
  'auctionsflag000000000001',
  'auctions',
  'Silent auctions: donor bidding, closing items and winner payment. Not part of the three pledge Pools.',
  false,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("name") DO NOTHING;
