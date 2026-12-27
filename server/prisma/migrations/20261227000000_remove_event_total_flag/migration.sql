-- Remove the `event-total` feature flag row again (#581): the total raised is
-- always shown (in the navbar of every donor page), so admins can no longer
-- switch it off. The row was seeded by 20261219000000_seed_event_total_flag;
-- that migration is history and is not edited. Idempotent by name.
DELETE FROM "FeatureFlag" WHERE "name" = 'event-total';
