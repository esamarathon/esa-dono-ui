# Test suite review

Audit of the unit/integration suites at this commit. Report only; no code changed. Rubric:
tdd/tests.md (behaviour through public seams, independent expected literals) and tdd/mocking.md
(mock boundaries only). AGENTS.md has 9 invariant bullets; the last packs three rules, so the
table has 11 rows.

## 1. Summary

- Verdict: broad and green (2327 tests, 0 skipped); most money/reversal behaviour is locked, but the guardrails cannot fail — thresholds sit 7–15 points below measured, `@dono/shared` is unmeasured, and the Stripe raw-body invariant is tested against a mirror of the app.
- Worst three: (1) thresholds + no `perFile` + shared unmeasured = regressions invisible; (2) `admin.test.ts` mocks its own services and asserts the echo of its stubs; (3) the moderator donor-email guard is a source-regex scan blind to `include: { donor: true }`.
- Cheapest three: raise thresholds to measured−0.5; coverage config for `packages/shared`; make the 409 test PATCH a _different_ channel (`routing.test.ts:454`).
- Prior audits (`docs/review-recommendations.md`, `docs/kimi-review-report.md`) review production code (`.js` era), not tests — no overlap except their #1 duplicate-webhook bug, now fixed and locked at `server/test/services/donation.test.ts:471`.

## 2. Numbers (real runs, 2026-12-22)

| workspace       | files | tests | skipped | wall-clock             | coverage stmts/branch/funcs/lines               | thresholds        |
| --------------- | ----- | ----- | ------- | ---------------------- | ----------------------------------------------- | ----------------- |
| server          | 117   | 1494  | 0       | 2m36s (154.8s vitest)  | 91.77 / 86.31 / 97.14 / 93.95                   | 77 / 65 / 87 / 79 |
| client          | 82    | 771   | 0       | 52.0s warm, 96.0s cold | 85.48 / 81.45 / 79.75 / 87.69                   | 78 / 65 / 68 / 80 |
| packages/shared | 7     | 62    | 0       | 1.0s                   | none (`test:ci` has no `--coverage`, no config) | none              |

- Root `npm run test:ci`: 4m17s locally, green; server/client twice each (client 3×), shared 62/62; no flakes.
- Nothing skipped. The 5 `test/scripts/*-migration.test.ts` files are excluded under PostgreSQL (`server/vitest.config.ts`); on SQLite they ran and are the 12 slowest tests (1.85–2.78s each — `prisma migrate deploy` per scenario).
- **Blocker:** without `npm run db:generate --workspace server` (CI runs it first), the server suite collects 0 tests (`ERR_LOAD_URL .../generated/postgresql/index.js`), coverage reports 0% and every threshold fails — poor failure mode.
- Client runs print one unhandled jsdom `AggregateError` (real XHR attempt, source unverified); runs stay green.
- **CI stage times** (4 green runs, `gh run view`): pipeline wall-clock = Container test, 445–575s (7.5–9.6 min); Test 143–199s, PostgreSQL 112–150s, Typecheck/Lint/Build ≤43s. `npm ci` + `db:generate` cost 7s/job (cache hit). Container test = image builds 2.5–4.5 min (frontend 36–159s, cache-sensitive) + `MODE=test` 101–135s + `MODE=ci` 141–171s. `test:ci` is ~2 min on the runner (local 4m17s ran alongside concurrent analysis).

## 3. Invariant coverage (AGENTS.md)

| invariant                                                                | test(s)                                                                         | verdict     | note                                                                                                                                          |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Stripe webhook before `express.json()` (raw body)                        | `routes/webhook.test.ts:214`; `services/stripe.test.ts:148`                     | **partial** | raw body locked at the router; `index.ts:60-62` order only via a mirror (`routing.test.ts:17`) — F3                                           |
| `tx` client in transactions; `createDatabaseClient()` serializes         | `services/database-concurrency.test.ts:15-146`                                  | **partial** | serialization locked with literal post-conditions; "use the `tx` client" half untested outside helpers                                        |
| Webhooks only via `withWebhooks(fn)`                                     | `services/webhooks/outbox.test.ts:43,63`; `donationPublisher.test.ts:789`       | **partial** | commit/rollback atomicity locked; "only through" unguarded (`delivery.test.ts:331` emits via cast non-tx client)                              |
| Moderator routes never return donor email                                | `routes/moderator-donor-email.test.ts:21` (scan); `staff-workflows.test.ts:798` | **partial** | F4                                                                                                                                            |
| Roles never from donating; allowlist needs `email_verified`              | `lib/roles.test.ts:40,50,73`; `services/donation.test.ts:1362-1369`             | **locked**  | fails if intake ever promotes donors                                                                                                          |
| Money = integer cents; totals COMPLETED+REFUNDED via `donationTotals.ts` | `lib/donationTotals.test.ts:36-72`                                              | **partial** | counting locked with literals; "incentive totals are never money totals" untested                                                             |
| Balance changes via `services/spend.ts` helpers                          | `services/spend.test.ts:81-90,515-533`                                          | **partial** | helper maths locked; "all changes go through the helpers" untestable as written — an inline write passes                                      |
| `RewardClaim.claim_data` is a JSON string                                | `routes/rewards.test.ts:264-268`                                                | **locked**  | compares literal `'{"data":"Outer Wilds"}'`                                                                                                   |
| Pledge routes to exactly one active Channel                              | `services/routing.test.ts:119-251`                                              | **partial** | no test refuses an inactive/unknown Channel                                                                                                   |
| Donation never reassigned (409)                                          | `services/routing.test.ts:442-457`                                              | **partial** | second PATCH re-sends the same `channel_id` — F6                                                                                              |
| Slug frozen while Event/Channel active                                   | `routes/events.test.ts:192`; `routes/channels.test.ts:508`                      | **locked**  | `channels.test.ts:519` allows a slug change on an inactive channel of an active Event — confirm this matches "its Event or Channel is active" |

## 4. Findings (by severity)

**F1. Coverage thresholds can't fail** — suite mechanics, `server/vitest.config.ts:53`, `client/vitest.config.ts:24`, mechanical.

> `// Thresholds updated to match current coverage levels (~79% statements).` … `statements: 77`

Measured 91.77 / 85.48 statements: 14.8 / 7.5 points of headroom, and `perFile` is off. Fix: thresholds = measured − 0.5, ratchet per PR.

**F2. `@dono/shared` has zero coverage instrumentation** — shared, `packages/shared/package.json:13`, mechanical.

> `"test:ci": "vitest run --reporter=junit"` (no `--coverage`, no config)

`money.ts`, `targetCap.ts`, `poolCredit.ts` — cross-cutting money code, unmeasured. Fix: add config + coverage thresholds.

**F3. I1 tested against a mirror, not the app** — server, `services/routing.test.ts:17`, mechanical.

> `// Mirrors index.ts: the webhook router needs the raw body before express.json().`

Test apps hand-copy the mount order; reordering `index.ts:60-62` fails nothing. Fix: export the mount table and use it in tests.

**F4. Moderator email guard is a pattern scan** — server, `routes/moderator-donor-email.test.ts:39`, judgement.

> `expect(code, file).not.toMatch(/donor:\s*{\s*select:\s*{\s*email\b/);`

Blind to `include: { donor: true }`, raw SQL, renames; its own comment admits behavioural tests cover "endpoints someone remembered". Fix: assert moderator payloads against a field allowlist.

**F5. `routes/admin.test.ts` mocks the subject and asserts the echo** — server, `admin.test.ts:284-302`, judgement.

> `vi.mocked(walletAdjust.adjustWalletCreditTx).mockResolvedValue({ … adjustment: 1000 });`
> `expect(res.body).toEqual({ … adjustment: 1000 });`

Eight own modules stubbed (mocking.md: boundaries only); expected == stub, cannot fail (same at :316, :355). Fix: happy paths through real services, as `staff-workflows.test.ts` does; keep the validation table.

**F6. 409 test can't catch reassignment** — server, `services/routing.test.ts:454`, mechanical.

> `.send({ channel_id: channel.id })` — both PATCHes target the same channel.

A handler that 409s identical resubmits but moves the donation elsewhere passes. Fix: second PATCH to another channel.

**F7. openapi-coverage parity is a hand-maintained mirror** — server, `server/test/openapi-coverage.test.ts:313-320`, mechanical.

> `const { default: webhookRouter } = await import('../routes/webhook.js');`

Catches spec/route drift both ways for its literal 21-router app; a router added in `index.ts` but not here is invisible; response shapes unchecked. Fix: derive mounts from `index.ts`; add schema conformance.

**F8. Tautologies (expected recomputed like the impl)** — server+client, `routes/admin-crud.test.ts:81-85`, `ThemeVariantSelect.test.tsx:87-91`, mechanical.

> `const after = await prisma.donor.aggregate({ _sum: { balance_remaining: true } }); expect(before.body.wallet_credit_cents.available).toBe(after._sum.balance_remaining);`
> `const expected = seasonForMonth(new Date().getMonth()); … expect(document.documentElement.dataset.season).toBe(expected);`

Assert the 4000 delta; pin the date (`vi.setSystemTime`) and a literal season — the second is real-clock dependent.

**F9. Assertions on internals** — server+client, judgement/mechanical.
`routes/schedule.test.ts:254-262` (exact Prisma `select` clause); `services/webhooks/delivery.test.ts:363-371` (create args incl. `last_error: null`); `middleware/donorAuth.test.ts:34-36` (`expect(res.status).toHaveBeenCalledWith(401)`); `services/auctionScheduler.test.ts:36-47` (mocks `closeAuctionTx`, asserts `toHaveBeenCalledTimes(2)` — mocks the subject; its "in its own transaction" claim is unverifiable); `IncentiveLists.test.ts:128-137` (setTimeout spy on delay literal 300). All break on harmless refactors. Fix: assert observable results via supertest/real rows; delete call-args assertions.

**F10. jsdom blind spots + silenced warnings** — client, `DonateFlow.test.tsx:617-627`, `SidebarLayout.test.tsx:200-212`, `test/setup.ts:10-13`, judgement.

> `// jsdom does no layout: pin the structure … expect(group).toHaveClass('grid', 'grid-cols-3');`
> `vi.spyOn(console, 'error').mockImplementation(() => {});`

Layout/colour as class strings proves nothing and shatters on refactors; the mute hides every `act()` warning in 82 files. Fix: drop class assertions; fail on act-warnings.

**F11. Real sleeps/sockets; shared DB** — server+client. `IncentiveLists.test.ts:855` (`setTimeout(r, CART_SYNC_DEBOUNCE_MS + 100)`), `middleware/requestLogging.test.ts:218-241` (real socket + 10ms poll race), `services/webhooks/dispatcher.test.ts:596,655` (real 5s poll loops). Plus `fileParallelism: false` + one shared DB (`server/test/setup.ts`) masking cross-file isolation; flaky-on-loaded-CI risk (structural). Fix: fake timers where the behaviour is a timer; keep dispatcher's concurrency tests, mark slow.

**F12. Duplicated coverage (dead weight)** — cross-suite, mechanical.
`client/test/lib/feedback/diagnostics.test.ts:19-25` ≡ shared `feedback.test.ts:153` (`scrubFeedbackSecrets`); `App.test.tsx:51-55` ≡ `Home.test.tsx:24-33`; one `text-sm` assertion ×3 (`MyWallet.test.tsx:348`, `ShareLinkButton.test.tsx:47`, `IncentiveLists.test.tsx:750`); sweep-credits in `reversal.test.ts:718` and `admin-crud.test.ts:89-147`; claim/pledgePlan boundary matrices copied into `spend.test.ts:592`, `pledge.test.ts:292`. Fix: delete the copies.

**F13. Cost/value** — judgement. Slowest tests (`test/scripts/*-migration.test.ts`) replay historical schemas nothing else can — keep. Priciest live tests `paymentRefund.test.ts` (1731 L) and `DonateFlow.test.tsx` (2864 L) carry only the F12-duplicated blocks — slim, don't delete. Worst value per mock: `admin.test.ts` (F5), `App.test.tsx` (11 mocks duplicating Home). Misplaced/missing: move `targetCap.test.ts` to `packages/shared`; unit-test `money.ts` float rounding (`amountToCents('1.1')`) and `auction.ts:26` `minNextBidCents`.

**F14. Integration-checklist gaps** (`docs/integration-testing.md`) — judgement. Producer truth is mostly locked (DON/RW/POLL/TARGET/POOL/REV/INC). At risk and docs-only: **M5** (hidden-shape republish after allocation change/requeue), **M4/Q1** ("Anonymous" removal signal — known overlay defect, no guard), **C7** (`limit/after/before` must be ignored), **L5** `WebhookQueueStalled` alert (the only operator signal for a wedged queue). Q2/Q9 is consumer-side. Fix: assert M5/C7/alert producer truth; Q1/Q2/Q9 stay e2e/manual.

## 5. Recommended action plan

**Delete or merge now:** F12 list (diagnostics scrub copy, App hero test, 2 of 3 `text-sm` checks, `reversal.test.ts:718-790` preview/confirm halves, spend/pledge claim-answer matrices).

**Rewrite to test behaviour:** F5 (`admin.test.ts` happy paths → real services), F9 (drop call-args/select/timer-spy assertions), F8 (independent literals, frozen clock), F10 (drop class assertions).

**Gaps to close first:** F6 (one-line fix), F3 (mount table), M5 + C7 + `WebhookQueueStalled` assertions, F13 shared unit tests.

**Guardrails for CI:** F1 threshold ratchet + `perFile` (or "files at 0%" check), F2 shared coverage, F7 mount derivation + schema conformance, fail-on-act-warnings, a CI comment that migration-replay is SQLite-only.

**CI cost (measured):** drop `Run tests in container` (MODE=ci re-runs both suites, −1m41s), trim MODE=ci to tests+build, fix the frontend image layer cache (36–159s swing).

## 6. Out of scope

`tests/e2e/` (manual stack; README last verified 2026-12-18, Compose form unrun, consumers built from sibling checkouts), the PostgreSQL CI job (this audit ran SQLite), prior reports' production findings, `scripts/e2e-*.ts`/`staging/*`, benchmarks. Slow-CI flakiness not simulated (F11 structural).
