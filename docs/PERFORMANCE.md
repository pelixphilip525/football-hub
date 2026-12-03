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

## Phase 6.3A player batch throughput (TEST Neon Postgres)

| Path | Measured |
| --- | --- |
| `batchInsertPlayers` (n=100, postgres.js TX + savepoints) | ~0.85 players/s |
| Per-entity `persistCanonical` player sample (n=10) | ~0.30 players/s |
| Unchanged replay (n=100) | ~4.6 players/s |

Root cause of Phase 6.2 ~0.18 clubs/s production: import scripts mostly called per-entity Neon HTTP writers instead of the transactional batch helpers. Batch path is production-capable for integrity (rollback/savepoints) but still Neon-latency bound; multi-row SQL inserts remain a follow-up optimization.

## Phase 6.3B production import throughput

| Metric | Measured |
| --- | --- |
| Wall time | ~1304 s |
| API wait | ~7.9 s (14 AF requests) |
| Persist (incl. TEST + prod + dependents) | ~1157 s |
| Players inserted (primary delta) | 228 (~0.20 players/s over persist window) |
| Coaches inserted | 13 |
| Ingestion records | 598 (~0.46 records/s wall) |
| Batch path | Executed (`batchInsertPlayers`; ~2065 SQL statement estimate) |

Includes full Arsenal TEST rehearsal + per-club sample TEST; not a synthetic micro-benchmark.

## Phase 6.3C.1 multi-row persistence (TEST Neon Postgres)

Root cause of ~0.20 players/s in 6.3B: per-player Neon/SQL round trips (registry, player, position, mapping, provenance, membership) plus TEST rehearsal amplification. `batchInsertPlayers` still loops single-row SQL inside one TX (~501 estimated round trips for n=100 → **0.56 players/s** this run).

| Path | n | Measured | SQL round trips |
| --- | --- | --- | --- |
| Per-entity `persistCanonical` | 10 | 0.37 players/s | ~5–8 / player |
| `batchInsertPlayers` | 100 | 0.56 players/s | ~501 estimate |
| `bulkPersistPlayers` (unnest multi-row) | 100 | **8.86 players/s** | **8** actual |
| `bulkPersistPlayers` | 500 | **34.15 players/s** | **32** actual |
| Unchanged bulk replay | 500 | — | **2** |

Target ≥5 players/s for bulk path: **met**. Remaining bottlenecks: Neon network RTT, chunk size tuning, enrichment paths still per-field until similar bulk updaters exist.

## Phase 6.2 ingestion throughput (TEST Neon Postgres)

Phase 6.1 production observed ~**0.35 records/s** (per-entity writers + Neon HTTP latency).

| Path | Measured clubs/s (TEST, n=20) |
| --- | --- |
| Per-entity `persistCanonical` (club+profile) | ~0.33 |
| Transactional batch `batchInsertClubsWithProfiles` | ~1.07 (~3.1× vs 6.1 baseline) |

Improvements shipped: registry batch warm (`warmRegistryCache`), stadium slug session cache, multi-row provenance helper, explicit target clients, transactional club+profile batch insert. Further gains require multi-row SQL upserts for registry/external maps without sacrificing UUID stability or match advisory locks. Evidence: `docs/ops/phase62-db-benchmark.json`.

## Phase 3 / 3.1 database performance notes

- Match listing filters (team home/away/either, competition, season, status/window, dates) run in SQL via Drizzle `and`/`or`/`inArray` — **before** pagination
- Stable keyset cursors on `(kickoff_at ASC NULLS LAST, id)` prevent duplicates/gaps when kickoffs collide or are null
- Explicit column projections on hot match/event/lineup paths (avoid unnecessary `SELECT *`)
- Scoped non-paginated reads use hard limits (`SCOPED_LIST_HARD_LIMIT` / per-repo caps)
- Composite/partial indexes for kickoff, home/away team, memberships, events, provider IDs, jobs

## Phase 5 benchmark placeholder

Run `npm run db:phase5-benchmark` for in-memory normalize/hash/resolve/merge throughput (100 / 1000 / 5000 records) and hash-skip verification on reprocess. When `TEST_DATABASE_*` is gated, includes a small checkpoint upsert microbench on the isolated branch only. Results are printed to stdout (not persisted).

**Sample Phase 5 run (local, not a production SLA):** ~15k–43k records/sec in-memory across 100/1k/5k; `hashSkipUnchanged: true`; TEST checkpoint microbench ~12s for small cursor advances. Do not extrapolate to live provider import.

### Phase 5.1 PostgreSQL-backed benchmark (isolated TEST) — clarified

Command: `npm run db:phase51-db-benchmark` (`PHASE51_BENCH_MAX` defaults to 500; n=100 measured).

| Metric | Value |
| --- | --- |
| Input clubs | 100 |
| Dependent matches inserted | 50 |
| Wall clock (clubs + matches) | ~241 s |
| Club-only throughput | 100 / 241 ≈ **0.415 clubs/s** |
| Mixed throughput (clubs+matches) | 150 / 241 ≈ **0.62 rows/s** (prior report used this mixed figure) |
| Unchanged reprocess | ~1.43/s |
| Storage Δ | ~393 KiB |

Bottleneck: Neon HTTP/pooled round trips per entity (registry find + upsert + domain upsert + country lookup), not CPU. Match path adds transaction + advisory lock round trips.

### Phase 5.2 low-risk optimizations

- Session cache: country ISO2 → id; entity registry by canonical key
- Batched lookups: `findTeamsBySlugs`, `findCountriesByIso2List`, `findCanonicalByExternalIds`, `findEntitiesByCanonicalKeys`
- Re-benchmark: `npm run db:phase52-db-benchmark` (`PHASE52_BENCH_N`, default 40)

**Measured Phase 5.2 (TEST, n=40 clubs, session caches on):**

| Metric | Value |
| --- | --- |
| Club insert wall | ~57.4 s |
| Club insert throughput | **~0.697 clubs/s** |
| Unchanged reprocess | ~2.25/s |
| Storage Δ | ~120 KiB |
| vs Phase 5.1 clubs-only (~0.415/s) | ~1.7× faster on this bounded run (Neon RTT still dominates) |

Round-trip heavy (registry + domain per entity via Neon). Not a production SLA.

### Phase 6.3C.4C player enrich and historical bulk path

- Retained-FD biography persist on production: ~16–27 player updates/s (chunk 100, 4 SQL round trips per club). Not comparable to bulk500 insert benchmarks (update-in-place vs insert).
- `bulkPersistMatches` TEST (6.4A-R): n=100 ~20.3 matches/s (9 SQL round trips); n=500 ~22.3/s (30); n=1000 ~46.2/s (37). Per-entity persistCanonical ~0.4 matches/s. Objective ≥5 matches/s met on bulk path.
- Production historical persist (6.4A-R2): ~38.2 inserted matches/s over 223.5s persist time (8528 inserts). Not a production SLA; Neon RTT and season size vary. End-to-end first persist wall ~353s before post-import integrity/backup.
- Phase 6.4B secondary persist: ~26.7 inserted matches/s over 210.1s persist time (5599 inserts, 609 SQL round trips). End-to-end ~459s including backup. Not a production SLA.
- Phase 6.4C Brazil/Saudi persist: ~29.1 inserted matches/s over 81.4s persist time (2372 inserts, 203 SQL round trips). End-to-end ~329s including backup. About 2.2 KiB SQL per inserted match. Not a production SLA.

### Phase 6.4E read-only statistics queries

Measured on primary with `EXPLAIN ANALYZE` inside one read-only transaction. Database execution for a Premier League, Bundesliga, or Saudi season aggregate is about 3.1 ms and uses `matches_competition_season_idx`. The client round trip is about 470 ms on the first call and about 240–250 ms afterward. Player prefix search scans 951 rows in 0.266 ms. No index was added. These are measurements, not a latency promise.

### Phase 6.1 production import duration

Full production stage wall clock ~36.6 minutes (`durationMs` ≈ 2,193,237) for 768 ingestion records (≈0.35 records/s), dominated by per-entity Neon round trips for 380 fixtures with TX locks. External API wait was small (10 requests, payloads cached for replay).
- Future partition candidates: `match_events`, `player_match_statistics`, `team_match_statistics` (documented only)
- Free-tier: monitor `system.storage_metrics` + `evaluateStorageUsage()` against `NEON_STORAGE_BUDGET_BYTES`; archive cold seasons to R2 Parquet before multi‑GB growth
- Phase 3.2 rehearsal measures actual `pg_database_size` / relation sizes on the isolated branch before and after migrate (never auto-delete)
