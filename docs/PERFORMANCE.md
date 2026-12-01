# Performance

## Do

- Server Components by default
- Shared caching + tagged revalidation
- Optimized images
- Lazy secondary sections
- Indexed queries + batch writes
- Pagination / windowing
- Precomputed summaries
- Independent live-score snapshots
- Background workers for sync

## Don't

- External football API calls per visitor
- Full-table scans in Node for dedupe
- Application-memory filtering of high-volume lists
- Unnecessary cross-database joins
- Persist unchanged poll snapshots
- Oversized client bundles
- Load entire historical datasets into memory
- Coerce bigint identities through `Number()`

## Live data

Serve from cache snapshots updated by workers. Adaptive scheduling under quota pressure.

Phase 4 engine adds process-local response cache + single-flight dedupe (not distributed), shared quota reservation, and priority-aware safety reserves. Do not wake Neon with idle polling loops.

Phase 4.1 observed API-Football free-plan headers: 100 requests/day and 10/minute. Cache-before-reserve remains the primary way to avoid burning quota on repeated identical reads.

## Phase 3 / 3.1 database performance notes

- Match listing filters (team home/away/either, competition, season, status/window, dates) run in SQL via Drizzle `and`/`or`/`inArray` — **before** pagination
- Stable keyset cursors on `(kickoff_at ASC NULLS LAST, id)` prevent duplicates/gaps when kickoffs collide or are null
- Explicit column projections on hot match/event/lineup paths (avoid unnecessary `SELECT *`)
- Scoped non-paginated reads use hard limits (`SCOPED_LIST_HARD_LIMIT` / per-repo caps)
- Composite/partial indexes for kickoff, home/away team, memberships, events, provider IDs, jobs

## Phase 5 benchmark placeholder

Run `npm run db:phase5-benchmark` for in-memory normalize/hash/resolve/merge throughput (100 / 1000 / 5000 records) and hash-skip verification on reprocess. When `TEST_DATABASE_*` is gated, includes a small checkpoint upsert microbench on the isolated branch only. Results are printed to stdout (not persisted).

**Sample Phase 5 run (local, not a production SLA):** ~15k–43k records/sec in-memory across 100/1k/5k; `hashSkipUnchanged: true`; TEST checkpoint microbench ~12s for small cursor advances. Do not extrapolate to live provider import.
- Future partition candidates: `match_events`, `player_match_statistics`, `team_match_statistics` (documented only)
- Free-tier: monitor `system.storage_metrics` + `evaluateStorageUsage()` against `NEON_STORAGE_BUDGET_BYTES`; archive cold seasons to R2 Parquet before multi‑GB growth
- Phase 3.2 rehearsal measures actual `pg_database_size` / relation sizes on the isolated branch before and after migrate (never auto-delete)
