-- #394: Event theme — an admin-set seasonal theme override ('winter' | 'summer')
-- for the Event. NULL means none: the calendar season is the fallback. The value
-- domain is validated in server/services/events.ts (400 on an unknown value).
-- Same model as the SQLite migration.
ALTER TABLE "Event" ADD COLUMN "theme" TEXT;
