# OverSeek engineering audit and modernization roadmap

17 December 2026 · Base revision `a1e883ee` · Six specialist reviews, two independent verification passes.

**Start with full order sync.** An incomplete response can be mistaken for evidence that orders were deleted upstream. Protect existing records before optimizing throughput. In parallel, restore queue admission and the local development runner.

## Evidence and scope

14 findings confirmed by code inspection; four narrowed (5, 6, 15, 16 below). The reviews traced representative paths and related tests, not every feature. No production data, incident counts, timings, or end-to-end runs were available. Scenarios are regression fixtures, not reports of customer losses.

Two local probes supplemented inspection: the installed BullMQ `Job.validateOptions` rejected `campaign-scheduled:uuid` and `feed_optimize:account:google:123` but accepted `campaign-send:uuid:123` and `campaign-scheduled-uuid`. No Redis jobs were submitted. Initializing `ts-node` with the server tsconfig under Node 26.14.0 reproduced `ts.sys.fileExists` failing before app startup.

Paths use `S` = `server/src`, `C` = `client/src`. Effort is relative: **S** localized change, **M** coordinated changes across callers and tests, **L** shared policy, persistence or query redesign. Priority reflects potential harm and recoverability, not measured frequency.

## 1. Protect orders and inventory

1. **Incomplete full sync can delete valid local orders — L.** `S/services/sync/OrderSync.ts:291–357`, `S/services/sync/BaseSync.ts:56–60,215–216`. Reconciliation runs before the completeness warning. The deletion threshold (greater of 10 or 30% rounded down) permits five deletions when only 95 of 100 orders arrive. Require reliable pagination and distinct source-ID coverage before deletion, accounting for intentional status exclusions. If coverage is uncertain, skip deletion and report incomplete without advancing the success checkpoint. **Gate:** truncate page two, repeat IDs across pages, and omit totals. Preserve omitted rows, their customer totals and search documents. A complete run must still reconcile genuine removals. Extend `S/services/sync/__tests__/OrderSync.metaPersistence.test.ts:350–395`.
2. **Older order snapshots can overwrite newer webhooks — L.** `S/services/sync/OrderSync.ts:133–178`, `S/routes/webhook.ts:139–182,466`, `S/services/CriticalEventOutbox.ts:52–61`. Locks serialize writes but do not establish source freshness. Compare normalized source versions inside the shared transaction; define missing and equal timestamp behavior. Record a stale snapshot as seen for reconciliation without emitting events or indexing stale fields. **Gate:** interleave both writers in both directions. Preserve the newer status, totals and customer attribution without duplicate paid events or deletion.
3. **Legacy purchase-order reversals can subtract stock never received — L.** `S/services/PurchaseOrderService.ts:407–451,515–519,630–681`, `server/prisma/schema.prisma:106`. Legacy receiving can skip a missing variation; reversal uses current rows. Use the guarded path's movement ledger or reject incomplete receipts atomically. Require manual reconciliation for historical receipts lacking proof. **Gate:** restore a skipped variation at stock 10, reverse, verify 10 remains. Also verify successful movements reverse only once. Extend `S/services/deliveryEstimates/receipts.test.ts:161–181`.

## 2. Restore blocked operations and development (parallel with 1)

4. **Scheduled campaigns can show scheduled without a queued job — M.** `S/services/MarketingService.ts:471–531`. The database changes and old job removal precede admission with a rejected two-part ID. Use a stable colon-free ID, recoverable scheduling state, and reconciliation for existing scheduled rows without jobs. **Gate:** real BullMQ schedule and reschedule leave exactly one correct delayed job; injected admission failure is visible and recoverable without duplicate sends.
5. **Inventory SDK declares missing fields — M, narrowed.** `packages/overseek-core/src/types.ts:159–166`, `S/routes/inventory/index.ts:57–60`, `S/services/InventoryHealthService.ts:102–147`. `sku` and `riskLevel` are not provided as declared. No internal SDK consumer found. Share a validated contract; test nonempty product and variation payloads through the SDK. **Defer to phase 5** unless external consumers confirm impact.
6. **Search Console SDK targets an absent route — M, narrowed.** `packages/overseek-core/src/client.ts:186–187`, `S/routes/searchConsole.ts:83–91,238–245`. No internal caller or registered `/keywords` handler found. Map supported analytics filters and response envelopes or deprecate the method. Test authenticated filters, rankings and empty results. **Defer to phase 5** alongside item 5.
7. **Bulk feed optimization fails before processing — S.** `S/routes/feeds.ts:394–414,498–509`, `C/pages/FeedsPage.tsx:381,397`. Four-part job IDs fail validation. Share a colon-free encoder between submission and status lookup; retain account and channel checks. **Gate:** real queue returns 202 through the API, completes work, exposes status to the correct account only.
8. **Immediate campaign retries can strand `SENDING` — M.** `S/services/MarketingService.ts:268–271,394–459,563–605`, `S/workers/index.ts:94–101`. Missing sender errors escape handling; retries exhaust and subsequent requests return 409. Mark terminal failure with diagnostics only for the current send occurrence. **Gate:** exhaust three attempts, restore sender, retry successfully; late failures cannot overwrite a newer attempt. Check delivery history before replaying any existing jobs.
9. **Server development runner fails to initialize — S.** `server/package.json:6,17–19,78–79`, `node_modules/ts-node/dist/configuration.js:91`. `ts-node` 10.9.2 expects a compiler API missing from the local TypeScript 7.0.2 export. Use a compatible runner and separate type checking. **Gate:** clean locked install, development startup and all three mock commands against disposable data. No production startup failure established.

## 3. Make financial results and order views trustworthy

10. **Order and profitability costs diverge — L.** `S/services/orderCogs.ts:102–124`, `S/services/ProfitabilityReportService.ts:165–218`. Explicit zero, variation parent checks and BOM fallback differ. For example, inheriting `(5 + 1) × 2` instead of honoring zero changes profit from 30 to 18 (derived from `S/services/orderCogs.test.ts:5–10`). Agree on cost precedence and extract one resolver. **Gate:** compare both paths for zero, null, parent mismatch, miscellaneous costs and BOM fallback.
11. **Mixed currencies can be summed under one label — M.** `S/services/ProfitabilityReportService.ts:112–125,224–225`, `S/services/tools/AnalyticsTools.ts:52–66`, `C/components/analytics/ProfitabilityReport.tsx:26,43–46`. The dashboard discloses no conversion; the tool checks a broader population after calculation. Validate only included orders before summing. Return actual currency and reject mixed totals consistently until grouped reporting is supported. **Gate:** single non-default currency, two included currencies, and a foreign-currency cancelled order.
12. **Top-margin tool returns recent lines — S.** `S/services/ProfitabilityReportService.ts:266`, `S/services/tools/AnalyticsTools.ts:58–62`. Sort a copy by numeric margin before taking five. **Gate:** oldest of six has highest margin; it ranks first and the lowest is omitted. Preserve the report's date ordering.
13. **Late order requests can replace newer results — M.** `C/hooks/useOrders.ts:120–182,252–255`, `C/pages/OrdersPage.tsx:227–239,372–378`. Cross-tab, visibility and delayed refreshes bypass effect cancellation. Give every refresh one request sequence and guard all state commits, including loading cleanup. **Gate:** resolve overlapping requests backwards, change filters and abort an older request while the latest remains pending. Check rows, pagination and loading.
14. **Order attribution fallback issues serial queries — M.** `S/routes/orders/attribution.ts:204–238,245–265,281–293`. Up to 50 eligible unresolved orders can trigger 50 serial session lookups. Batch remaining identities, preserving account boundaries, latest-match selection and the −30-day/+24-hour window. **Gate:** one and 50 eligible orders have constant fallback query count and identical match semantics.
15. **Transient attribution failures look like misses — S, narrowed.** `C/hooks/useOrders.ts:193–234`, `C/pages/OrdersPage.tsx:314–332`. Network and parse errors cache `null`; HTTP failures remain unresolved. Separate confirmed empty, pending and failed states; bound retries. **Gate:** recover from each failure without remounting or refetching true misses.

## 4. Bound work as stores grow

16. **Segment count polling scales with mounted cards — M, narrowed.** `C/components/segments/CustomerSegmentCard.tsx:26–34`, `C/pages/SegmentsPage.tsx:68,306,330`, `S/services/SegmentService.ts:182–192,255–262`. Each distinct card configures a polling query; cache and visibility affect actual traffic. Batch counts per account with stable keys and invalidation. **Gate:** 100 mounted cards, one foreground request per initial load, poll and manual refresh. Measure database calls too.
17. **Conversion reports load full datasets — L.** `S/services/analytics/cro.ts:22–51,107–137`, `C/components/analytics/CROView.tsx:14–22`. Both all-time views load matching sessions and purchases before grouping. Aggregate separately in PostgreSQL. **Gate:** preserve session `lastActiveAt` versus event `createdAt`, missing dimensions, repeat purchases and purchase-only groups; database rows returned should scale with groups.
18. **Acquisition detail is unbounded — L.** `S/services/analytics/acquisition.ts:49–112`. A 50-channel limit does not bound raw URLs within each channel or in-memory conversion sets. Aggregate normalized channels and distinct converting sessions in SQL; paginate referrers separately. **Gate:** 100,000 distinct URLs in one channel yield bounded response detail and unchanged conversion and exit rates.

## 5. Rollout and measurement

- Deliver each fix with a failing regression case first. Keep sync safeguards separate from query optimization. Use disposable PostgreSQL and Redis fixtures for transaction and queue behavior; mocked clients cannot verify admission.
- Before rollout, count incomplete syncs, reconciled deletions, scheduled campaigns missing jobs and stuck sends. Review historical discrepancies against WooCommerce and delivery records before repairing or replaying anything.
- For items 14 and 16–18, capture query count, rows returned, response bytes, peak process memory and p95 duration on the same small and large fixtures before and after. Compare output parity before switching callers. No speedup estimate is justified yet.
- Finish SDK compatibility work (5–6) with versioned contract tests. Extract shared logic where these tests establish the boundary. File length alone is not a reason to rewrite a feature.

## Phase 4 verification — 17 December 2026

Local PostgreSQL 17, Prisma, one warm-up followed by six timed service calls per fixture. Each fixture ran in its own Node process. Times exclude HTTP, response serialization and rendering. Peak RSS includes the Node runtime and Prisma, not PostgreSQL. These small samples describe this fixture only; the slowest sample is also the nearest-rank p95.

| Fixture | DB calls before → after | Median ms | Slowest ms | Peak Node RSS MiB | JSON bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Device + source, 100 sessions | 6 → 2 | 4 → 2.5 | 5 → 3 | 210 → 220 | 222 → 222 |
| Device + source, 100,000 sessions | 6 → 2 | 377.5 → 35.5 | 431 → 46 | 376 → 216 | 240 → 240 |
| Acquisition, 100 URLs | 3 → 1 | 3 → 3 | 4 → 3 | 218 → 202 | 3,572 → 132 |
| Acquisition, 100,000 URLs | 3 → 1 | 234.5 → 227 | 263 → 229 | 306 → 215 | 3,788,981 → 141 |
| 100 simple segment counts | 300 → 2 | 202 → 25.5 | 205 → 26 | 229 → 217 | 1,281 → 1,281 |

- Analytics fixtures: one Google authority, unique URLs, two devices, one purchase per five sessions. Three conversion groups and one channel returned. The acquisition gain is mostly in memory and response size. `domainCount` counts distinct original referrers; `domains` now contains up to 20 examples, one per authority, each at most 512 characters.
- Segment fixture: 10,008 customers, 100 distinct spend thresholds. The baseline ran the old route's lookups sequentially, not 100 concurrent browser requests. JSON sizes compare the same ID-to-count map. The new endpoint accepts up to 100 IDs; more complex criteria can require multiple database scans. The client test verifies one request on mount, foreground poll and manual refresh for 100 cards.
- Run `server/src/services/analytics/reportAggregation.integration.test.ts` with `TEST_REPORT_DATABASE_URL` pointing at a disposable PostgreSQL database. It uses temporary tables to check date boundaries, tenant isolation, repeat purchases, missing dimensions, capped details, and mixed segment rules.

## Phase 5 verification — 17 December 2026

- **Finding 5:** `getInventoryHealth()` validates the existing wire format. SDK callers should use `id` (local parent), `wooId` (product or variation), `name`, `image`, `stock`, `velocity` (formatted string) and `daysRemaining`. There is no separate SKU or risk label. The service and SDK both check `inventory-health.v1.json`.
- **Finding 6:** `getKeywordRankings()` now requests `/api/search-console/analytics` and maps `query` to `keyword`, preserving server order and percentage CTR. Replace `startDate`/`endDate` with `days` (1–365, default 28); absolute dates are rejected. `siteUrl` selects a property. `limit` trims the returned set locally (up to 500 provider rows). The existing service can return an empty set on provider failure. The Fastify test uses the built SDK with stubbed authentication and analytics.
- Live and preview BOM calculations now share stock pooling and rounding. Repeated requirements for the same stock owner are summed before calculating the number of buildable units.
- Verification: 72 core tests, 86 targeted server tests and 4 client tests passed, plus CommonJS and ESM builds and server/client typechecks.

## Phase 6 — release rehearsal

**Regression checks:** Both production builds passed. Server Vitest: 4,139 passed, 133 skipped, with `TEST_REPORT_DATABASE_URL` and `TEST_BULLMQ_PORT` enabled. A separate concurrent admission test with `TEST_CAMPAIGN_DATABASE_URL` pointing at the disposable upgraded schema and `TEST_BULLMQ_PORT` set confirmed that only one immediate send won and the superseded scheduled job could not send. The 12 startup and recovery unit tests passed. Client Vitest: 265 files passed initially; all 220 tests in the other 24 files passed on rerun after binding jsdom storage explicitly on Node 26. Vite warned about the 556 kB minified ECharts chunk.

**Existing database upgrade:** On disposable PostgreSQL 17, generated a baseline from `a1e883ee`'s Prisma schema and seeded scheduled, sending, failed and sent campaigns. Prisma deployed `20261217000000_campaign_dispatch_job`, preserved all four rows with `dispatchJobId = NULL`, reported no pending migration on a second deploy and found no Prisma schema diff. This tests the additive upgrade only; the generated baseline does not reproduce historical custom SQL or a production migration ledger.

**Fresh install blocker (resolved in Phase 7):** The historical chain alters `ConversationChannel` without creating the type, so direct Prisma replay stops at `20260115000000_add_sms_channel` (P3018, SQLSTATE 42704). The September repair is pinned to an older image and requires a matching existing schema. Use the [startup wrapper](migration-history-repair.md#fresh-databases) for new databases. Do not mark the failed migration applied or use `db push` to bypass it.

### Existing installations

Run `npm run db:preflight` in the candidate checkout with `DATABASE_URL` set to
the restored database (or set it in `server/.env`). Inside a candidate API image
with `DATABASE_URL` provided, the equivalent command from the server directory
is `node scripts/migration-repair/preflight.js`. It runs independently of startup;
it does not migrate, repair, enqueue or send. A nonzero exit means stop and review.
An empty database has no ledger and should use the [fresh install procedure](migration-history-repair.md#fresh-databases).

The report checks applied migration names, order gaps, failures, checksums,
columns used by this upgrade and index-name conflicts. It is not a complete
schema diff or a Redis inspection. `campaigns[].unbound` counts campaigns without
a persisted dispatch ID; before this upgrade all existing campaigns are unbound.
Treat these counts separately from `errors`. Check BullMQ `campaign-send` and
delivery logs before proceeding. Do not flush Redis.

- A valid legacy `campaign-scheduled:<id>` can be claimed only when due and
  unstarted. An immediate `campaign-send:<id>:<timestamp>` cannot claim a
  scheduled campaign. A previously claimed occurrence must match its dispatch ID.
- Every 15 minutes, reconciliation checks rows unchanged for at least five minutes.
  Missing or terminal scheduled jobs become `FAILED` or `PARTIAL` and lose their
  scheduled time; the warning records the original time. Unbound `SENDING` and
  `DEFERRED` rows and mismatched job payloads are reported for review. Confirm
  recipients already delivered before taking any manual action.
- Compare full order sync diagnostics with `X-WP-Total` and `X-WP-TotalPages`
  from the store and the proxy. A changing count, duplicate page or invalid row
  stops the final sweep and checkpoint. Prior page upserts may already be saved.
- For legacy receipts lacking verifiable movements, use purchase order reversal
  review. Profitability requires one known currency per report. SDK consumers
  should use `days` rather than Search Console `startDate`/`endDate`.
- Snapshot search indexes. Check existing field types, especially `orders.number`
  (keyword). On conflict the new API keeps the index, reports degraded readiness
  and retries. Resolve with a reviewed reindex; older startup code can **delete
  and recreate** a conflicting index. Do not roll back onto a conflicting mapping.
  Existing order documents need a normal resync for display-number search.

### Upgrade sequence

1. Rehearse on a restored backup. Check Prisma migration status against the prior release, including unresolved failures. From `a1e883ee` expect exactly `20261217000000_campaign_dispatch_job`, `20261217010000_lifecycle_purchase_email` and `20261218000000_automation_due_scan`. Build core before both applications and regenerate Prisma Client from the updated schema.
2. Pause campaign admissions and scheduling, drain active sends and stop old workers before switching versions. Capture campaign statuses, delivery counts and Redis job IDs. Apply `npm run db:migrate` from the root before starting new workers. Do not wrap concurrent index builds in a transaction. Confirm the nullable `MarketingCampaign.dispatchJobId` column exists, both `WooOrder_lifecycle_email_date_idx` and `AutomationEnrollment_due_scan_idx` are valid, and no migrations remain pending.
3. Start matching API, scheduler and worker versions. Require `/health/ready` to report `healthy` with all three checks true: HTTP 200 alone also allows degraded search. Check queue admission and cancellation on a test account. Review missing or terminal campaign jobs after reconciliation; compare delivery records before any retry. Verify a complete order sync and compare sample order costs, currencies and segment counts against source records.
4. If reverting, pause admissions and drain workers again. Keep the additive column and indexes. Reconcile outstanding new-format jobs before resuming older workers, which do not enforce the new occurrence IDs. Do not replay historical deliveries or uncertain stock movements automatically.

## Phase 7 — fresh installation

Resolved the Phase 6 clean-install blocker through the [startup wrapper](migration-history-repair.md#fresh-databases). On disposable PostgreSQL 17, 60 checksummed baseline entries plus 18 subsequent Prisma migrations produced 78 completed records, no pending migrations and an empty Prisma schema diff. The native test exercised a delivery trigger, production-range and quota checks, custom indexes, refusal of untracked tables, rollback during history insertion and a second startup preserving application data and migration IDs. The failed Phase 6 database still stopped at P3009.

The plugin download verified and installed in temporary storage. The production build started workers and schedulers, returned 200 from `/health/live` and `/health/ready`, and shut down cleanly. PostgreSQL and Redis were live; a local endpoint returned 403 for Elasticsearch, so readiness was degraded. Search functionality was not verified.

## Phase 8 — Elasticsearch and global search

Tested against a disposable Elasticsearch 9.2.4 single node (the Compose version, 512 MiB heap), PostgreSQL 17 and Redis. The compiled API started workers and schedulers and reported all three dependencies healthy. A deliberate keyword-to-integer mapping conflict on a temporary index returned HTTP 400 and preserved the original document. Existing mapping conflicts now need an explicit migration; startup never deletes an index to resolve one.

Product rebuilds write batches without waiting for a refresh on each one. After the scan, they refresh the index and prune only older or unversioned documents for the selected account. The projection marker advances only after successful cleanup. This is an incremental repair, not an atomic index swap: successful batches may become visible before a later batch fails. Existing version-3 installations do not automatically rebuild. Newly indexed orders include the WooCommerce display number; existing documents need normal resync or reindexing to gain that field.

`/api/search/global` now returns the fields used by the command palette only: product ID/name/SKU, customer ID/name/email, and order ID/number/status. The server issues one `_msearch` with three scoped searches, five hits per type, a three-second search timeout and a four-second transport timeout without retries. Missing responses, provider errors, shard failures and timeouts produce HTTP 503. The palette cancels obsolete requests on account, query and mode changes and distinguishes outages from empty results.

### Local comparison with `a1e883ee`

In a separate recovery rehearsal a local proxy returned 503 at startup, then forwarded traffic to the live cluster. The same API process returned HTTP 200 with degraded readiness at 1.25 seconds and healthy readiness at 61.21 seconds after the first scheduled retry. It exited cleanly on SIGTERM.

One synthetic account, 1,000 products (12 variations each), 1,000 customers (1,000-character raw note each) and 1,000 orders (five lines each). Both versions queried the same refreshed indexes. Five warm-up pairs then 50 timed pairs per query, alternating execution order. All three final result ID lists matched. Timings include the service call and Elasticsearch over loopback; bytes are the uncompressed JSON result, excluding HTTP headers. Each query went from three parallel requests to one multi-search. Payloads shrank; there was no measured median latency improvement.

| Query | JSON bytes before → after | Median ms | p95 ms |
| --- | ---: | ---: | ---: |
| `Blue shirt` | 4,006 → 326 | 4.02 → 4.23 | 4.53 → 4.74 |
| `@shop.test` | 5,751 → 356 | 4.20 → 4.42 | 5.10 → 5.49 |
| `WC-1234` | 1,240 → 152 | 3.29 → 3.57 | 4.17 → 4.10 |

For `server/src/services/search/elasticsearch.integration.test.ts`, set `TEST_ELASTICSEARCH_URL` to `http://127.0.0.1:<port>` on a disposable node whose cluster name starts with `overseek-test-`. The suite initializes the five application index names, uses random account IDs, and removes only those accounts' test documents. It includes a deliberately invalid stock quantity to exercise a rejected bulk write.

## Phase 9 — frontend loading and flow editing

Vite 8's recursive manual groups pulled shared dependencies into feature bundles. Rolldown now groups only matching packages. Protected layouts, secondary public pages, the flow canvas and analyst Markdown renderer load on demand. The largest ECharts chunk is 357 kB; chart routes still need supporting chunks, including zrender.

Cold Chromium contexts against local production builds before and after Phase 9, service workers blocked, API responses stubbed. Counts cover unique local JS requests through network idle. Gzip is estimated by compressing each requested file separately; these are payload measurements, not load times.

| Route | JS files | JS bytes before → after | Gzip bytes before → after |
| --- | ---: | ---: | ---: |
| Login / signed-out dashboard redirect | 36 → 24 | 2,441,677 → 780,120 | 771,897 → 248,820 |
| Landing | 36 → 25 | 2,441,677 → 786,904 | 771,897 → 250,961 |
| Register | 36 → 27 | 2,441,677 → 787,364 | 771,897 → 251,596 |
| Privacy | 36 → 26 | 2,441,677 → 784,608 | 771,897 → 250,800 |
| Signed-in flow list | 47 → 38 | 3,111,295 → 984,600 | 968,086 → 311,760 |

The canvas uses the same validation issues as the health panel and indexes connections instead of scanning all edges per node. Median `validateFlow` time on valid linear graphs in Node 26 (five warmups, 25 samples) fell from 6.609 to 0.170 ms for 1,000 nodes and 51.963 to 0.525 ms for 3,000. This excludes rendering and draft persistence.

`useFlowInsights` scopes responses to the flow, account and session, validates each payload separately and defers enrollment and run-event requests until Insights opens. Chromium rendered analyst Markdown from the list, opened a visible canvas node and showed the metrics fallback for malformed analytics. The full-screen editor covers the analyst launcher, so the analyst check ran from the list. Client production build, Vite config typecheck and 38 focused tests passed.

## Phase 10 — lifecycle automation scheduler

The startup and six-hour `NO_PURCHASE_IN_X_DAYS` scan now selects up to 500 eligible customers per query, ordered by account-local Woo ID. PostgreSQL checks qualifying orders by nonzero customer ID first, falling back to case-insensitive billing email only when no ID match exists. A shared cutoff admits candidates for the shortest configured window, then each automation applies its own strict cutoff. Invalid intervals are skipped after applying the existing 90-day default. A process-local guard prevents overlapping scans; it does not coordinate replicas. Pages use separate reads, so later pages can reflect concurrent purchases.

On disposable PostgreSQL 17 with the Prisma adapter, 10,000 customers and 100,000 completed orders (ten per customer, every third customer matched by email), both selectors returned identical ordered customer IDs and last-purchase timestamps after sorting the old results. One warm-up pair then seven alternating pairs: median selection time **214 → 61 ms**, rows transferred **110,000 → 2,000**, database calls **2 → 5** including the final empty page. This excludes enrollment, deduplication and queue writes, which still run per trigger. `EXPLAIN ANALYZE` confirmed indexed customer pagination, ID lookups and email fallback.

Apply `20261217010000_lifecycle_purchase_email` via `npm run db:migrate` from the repository root before deploying the scheduler. It creates a partial expression index concurrently, outside a transaction. Verified the upgrade from 78 migrations and a fresh 79-migration installation, including restart, valid index and empty schema diff. Server build, typecheck, ten scheduler/trigger tests, one PostgreSQL pagination and identity test (`TEST_REPORT_DATABASE_URL`) and the native fresh-install test passed.

## Phase 11 — automation queue recovery (18 December 2026)

The minute ticker now walks active enrollments in `(nextRunAt, id)` order up to a fixed sweep horizon. Each tick reads one page plus a lookahead instead of counting the entire backlog. It pipelines up to 100 submissions using the original schedule-based job IDs. New rows behind the cursor are picked up on the next sweep. The cursor advances only after BullMQ acknowledges the page; it is process-local and resets on restart. Waiting, prioritized and paused jobs count toward the 500-job recovery threshold. This is an observation, not a global reservation across producers.

The worker checks the persisted schedule after acquiring the enrollment lock. A stale occurrence cannot advance a newer schedule. Lock contention and early delivery defer the same job before any action runs. Retained failed and completed occurrences still require operator reconciliation; never delete their evidence to force a retry.

On disposable PostgreSQL 17 and Redis 8.0.2, one active flow with 100,000 due enrollments, no consumers, empty waiting list before each sample. Two warm-up pairs and 15 alternating pairs measured selection and admission of 100 jobs: median **23.6 → 4.4 ms**, maximum **30.1 → 14.7 ms**. This excludes action execution and delivery. The old path counted and selected, then awaited 100 individual adds; the new path checked depth, selected 101 rows using `AutomationEnrollment_due_scan_idx` and submitted one bulk pipeline.

Apply `20261218000000_automation_due_scan` via `npm run db:migrate` from the root. Verified the upgrade and a fresh 80-migration install with restart and schema diff. Server build, typecheck, 17 focused unit tests, two live queue tests and the native install test passed. The integration suite uses `TEST_REPORT_DATABASE_URL` for session-local tables and `TEST_BULLMQ_PORT` for a disposable loopback Redis; it covers two producers, 203 tied timestamps, deleting the cursor row, late arrivals, retained failures and completions, and lock contention.

## Phase 12 — release rehearsal (18 December 2026)

**Local result:** Both production builds and lint commands passed on Node 26. ESLint reported 289 client warnings and one server warning. Core: 72 tests passed. Full Vitest runs: 4,287 server tests in 437 files and 1,813 client tests in 291 files, no skips. Enabled native PostgreSQL delivery, order totals, contact materialization, attribution, analytics, lifecycle, campaign and automation recovery fixtures, PGlite contact status, BullMQ and Elasticsearch. After the full run, targeted checks covered the additional search configuration regression and a lint-only invoice pathname change. The separate Node script suite passed 38 tests and skipped the historical native repair fixture, which requires the pinned September image; the current image's refusal is tested.

**Database:** On PostgreSQL 17, installed a separate 77-migration fixture with the prior Prisma schema, seeded four campaign states, a completed order and an active enrollment, then ran the root migration wrapper with incident repair disabled. All 77 prior migration IDs and checksums were unchanged, all 80 records completed, the campaign dispatch IDs remained null and both new indexes were valid. Order amount/currency and enrollment status/schedule survived. A second deploy had no pending migrations and the Prisma schema diff was empty. A separate empty install and restart also passed. This synthetic history is not a production backup.

**Runtime:** The compiled production API started workers and schedulers with PostgreSQL 17, Redis 8.0.2 and Elasticsearch 9.2.4. `/health/live` and `/health/ready` returned 200, all three readiness checks passed and SIGTERM drained cleanly. The immutable plugin download (2.25.16) verified and installed into temporary storage; reinstall changed no files. Startup now validates `ELASTICSEARCH_URL`, the setting used by Compose and the search client. An unsupported URL failed startup without printing its credentials.

**Before rollout:** Follow the [upgrade sequence](#upgrade-sequence) on a restored backup. CI now provisions PostgreSQL and Redis for the startup, SQL and queue checks. The hosted Node 22 workflow and Docker images were not run locally. Verify those builds and the store-specific delivery and inventory checks before production rollout.

## Existing-install rehearsal — 19 December 2026

On disposable PostgreSQL 17, the read-only preflight accepted 77 matching
migrations with three pending and 80 with none pending. A separate damaged
copy reported a conflicting index, wrong dispatch column type, unresolved
migration and checksum drift. The native installer test checks missing and
complete ledgers and that preflight preserves migration records.

Using the server and Prisma client built from `a1e883ee`, created the previous
search mappings and an order document. The candidate added `orders.number`
without changing the document. On a second Elasticsearch 9.2.4 node with
an incompatible numeric `orders.number`, initialization failed as expected
and preserved the index UUID and document.

Redis 8.0.2 held two paused legacy immediate jobs and one delayed schedule
created with BullMQ 5.56.0. Reconciliation reported two unbound in-flight rows
for review and changed none. Candidate → prior server → candidate all verified
startup migrations, campaign reads and writes, healthy dependencies, the same
three queued jobs and clean shutdown on the upgraded schema. This tested
**paused** rollback, not safe concurrent execution of old and new workers.
The prior build used locally available dependencies, not a published image.
No external mail was sent. Seven migration checks and 59 focused server tests
passed, along with the server build and lint (one existing warning).
