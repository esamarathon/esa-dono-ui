-- Finish the goal -> target rename (#510) inside stored JSON. The rename
-- migration rewrote PledgeItem.kind and PoolCredit.category, but a pooled
-- pledge's confirmed_plan and a pool-credit batch's request/result still carry
-- "kind":"GOAL" and the "goal" Pool key. Fulfillment matches the plan against
-- PledgeItem.kind, and a batch retry compares request_data byte for byte, so
-- both would fail on rows written before the deploy.
-- The values are written by JSON.stringify (no whitespace). The patterns cannot
-- match inside a JSON string value: there a quote is escaped as \".
UPDATE "PendingPledge"
SET "confirmed_plan" = REPLACE(REPLACE("confirmed_plan", '"kind":"GOAL"', '"kind":"TARGET"'), '"goal":', '"target":')
WHERE "confirmed_plan" LIKE '%"kind":"GOAL"%' OR "confirmed_plan" LIKE '%"goal":%';

UPDATE "PoolCreditBatch"
SET "request_data" = REPLACE(REPLACE("request_data", '"kind":"GOAL"', '"kind":"TARGET"'), '"goal":', '"target":')
WHERE "request_data" LIKE '%"kind":"GOAL"%' OR "request_data" LIKE '%"goal":%';

UPDATE "PoolCreditBatch"
SET "result_data" = REPLACE("result_data", '"goal":', '"target":')
WHERE "result_data" LIKE '%"goal":%';
