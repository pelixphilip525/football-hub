# Data ingestion & reconciliation

Phase 16A.4 collection plan: `docs/ops/phase16a3-collection-plan.json`. Execution is disabled. The initial Football-Data.org pass is 24 requests for fixtures and standings across the 12 in-scope free-plan competitions, plus 6 retry requests. A daily repeat is the planned frequency. API-Football current-season collection stays at 0 requests because the free plan rejected season 2025. No schedule is active.

## Pipeline stages

1. Schedule  
2. Retrieve  
3. Validate response  
4. Normalize  
5. Resolve entities  
6. Detect duplicates  
7. Reconcile  
8. Quality validation  
9. Conditional batch upsert  
10. Storage routing  
11. Cache invalidation  
12. Sync reporting  

Orchestrator: `src/lib/ingestion/ingestion-engine.ts` (in-process library). Stage list still documented in `pipeline.ts`.

Phase 4 delivers **retrieve** (API engine + adapters). Phase 5 implements normalize → resolve → merge → conditional upsert helpers, checkpoints, provenance, and conflict routing. **Workers are not started in Phase 5** — call sites remain server scripts/tests only.

Phase 6.3A adds production writers for **players**, **coaches**, **player season memberships**, and **coach appointments**, plus country-qualified competition identity (`competition-identity.ts`) and `batchInsertPlayers`. Provider capability matrix: `src/lib/ingestion/provider-capabilities.ts`.

**Phase 6.3B** (`npm run db:phase63b-import -- --execute`): first live player/coach import for seven EU clubs via AF squads/coaches with TEST rehearsal → production, explicit `batchInsertPlayers`, observation-dated memberships (no invented season), Al Nassr quarantined on open AF 307 conflict. Approvals: `OWNER_PHASE63B_API_OK` / `OWNER_PHASE63B_IMPORT_OK`. Evidence: `docs/ops/phase63b-import-evidence.json`.

**Phase 6.3C.1:** no live import. Added `bulkPersistPlayers` (true multi-row `unnest` inserts + prefetch). Integrity correction plans for Bundesliga country, AF 307, AF 1374. Restore-verified 6.3B dump. Evidence: `docs/ops/phase63c1-planning-evidence.json`.

Phase 3 DB foundations (ingestion tables exist; live fetch still gated):

- `ingestion.providers`, `external_entity_ids`, `entity_aliases`, `source_provenance`
- `provider_coverage`, `data_conflicts`, `entity_merges`
- `import_batches`, `import_errors`, extended `sync_checkpoints`

## Workloads

### Initial ingestion

Resumable imports, checkpoints, bulk batches, dependency-aware order, coverage tracking, storage monitoring.

### Continuous sync

Adaptive intervals targeting (when capacity allows):

| Data | Target |
| --- | --- |
| Live scores / events | 15–30s |
| Team match stats | 60s |
| Player match stats | 60–120s |
| Lineups near KO | 5–10m |
| Fixtures | 30–60m |
| Transfers | 1–6h |
| News | 15–30m |

High-frequency work runs in `workers/`, not assumed Vercel Cron.

## Entity resolution

- One canonical entity per real-world football object
- Indexed candidate matching with entity-specific rules
- **Never** match players solely by name
- Uncertain matches → review queue
- Reversible merges + audit history

## Upserts

- Content hashes skip unchanged rows
- Preserve valid values when incoming fields are null
- Reject stale updates
- Allow verified corrections / explicit deletions
- Unique constraints enforce integrity in PostgreSQL — do not load full tables into JS for comparisons

## Phase 5 module map (implemented)

| Concern | Path |
| --- | --- |
| Normalizers + contracts | `src/lib/ingestion/normalizers/`, `contracts/` |
| Content hash | `content-hash.ts` |
| Entity resolution | `entity-resolver.ts`, `candidate-matcher.ts` |
| Merge + validation | `merge-policy.ts`, `validation/` |
| Upsert decisions | `persistence/upsert-helpers.ts` |
| External ID upsert + conflicts | `src/lib/db/repositories/external-ids.ts` |
| Checkpoints (dual) | `checkpoints.ts` + `ingestion.sync_checkpoints` |
| Job orchestration cursor | `system.sync_jobs.checkpoint_json` via `createSqlStore` |
| Storage pressure | `storage-guard.ts` + `NEON_STORAGE_BUDGET_BYTES` |
| Synthetic dataset | `tests/fixtures/phase5-synthetic/` |

## Checkpoints bridge

- **`ingestion.sync_checkpoints`** — provider/workload coverage cursor (`coverage_json`, `last_success_at`). Advanced only after durable writes (`advanceCheckpointAfterCommit`).
- **`system.sync_jobs.checkpoint_json`** — lease/resume metadata for workers (max attempts, resume token). Not a substitute for provider coverage cursors.

## Provenance granularity

Write `ingestion.source_provenance` only when `shouldWriteProvenance` detects a new `content_hash` (skip identical hashes). Payloads stay small; never store full raw provider polls by default.

## Event keys

`buildEventKey` in `normalizers/shared.ts`: prefer provider `stableId` when present; otherwise deterministic derived keys (`api_football:h:…`). DB uniqueness on `(match_id, event_key)` — verified in Phase 3.2 integration; Phase 5 unit tests cover builder semantics.

## Phase 5.1 production readiness (initial-import scope)

| Entity | Writer status |
| --- | --- |
| country, region | Production (`createProductionPersistCanonical`) |
| competition, competition_season | Production |
| club / national_team / team | Production |
| stadium | Production |
| match (+ scores/status history) | Production; concurrent soft-identity via `pg_advisory_xact_lock` **on the same postgres.js transaction** as the upsert |
| participation | Production |
| standings, transfers, events, lineups, media, player, coach | **Unsupported** — explicit reject (standings/transfers await uniqueness migration) |

Default production engine path wires `createProductionPersistCanonical` (no silent synthetic IDs).

### Match identity guarantees

1. Provider `external_entity_ids` mapping is authoritative when present.
2. Soft fixture merge: same competition season + home + away + kickoff **hour** window (not a UNIQUE constraint on home/away/season).
3. Missing kickoff → lock key `unknown`; no unsafe auto-merge with timed fixtures.
4. Ambiguous window (≥2 rows) → conflict / no silent merge.
5. Advisory lock alone is insufficient across Neon HTTP vs postgres.js — locked path must write inside the locked transaction.

### Import safety

- Dry-run planner: `buildPhase6InitialImportPlan()` — countries, seven primary leagues, seasons, clubs, stadiums, **OpenFootball PL 2024–25** representative fixtures.
- Verified OpenFootball downloadable dataset (Phase 4.1 smoke): `openfootball/football.json/master/2024-25/en.1.json` (not a logical `england/1-premierleague/...` path). Season folder `2024-25` + `en.1.json` → Premier League; ~380 matches; CC0.
- Fail-closed preflight: `runImportPreflight()` — owner approval, DB target, durable SqlStore, schema/quota path, writers, dependencies, storage protection, request/record budgets, **backup recoverability or explicit waiver token** (never silent).
- Standings/transfers/players/coaches/events/lineups excluded for 6.1.
- Rate-limit UNIQUE: recommended, not mandatory when SqlStore advisory path is exclusive (`drizzle/proposals/0002_rate_limit_windows_unique.md`).

### Phase 6.1 execution (complete)

Command: `OWNER_IMPORT_APPROVAL_TOKEN=OWNER_IMPORT_OK npm run db:phase61-import`

| Metric | Actual |
| --- | --- |
| External requests | 10 / 25 |
| Production ingestion records | 768 / 1280 |
| Competitions | 7 (+ PL historical season 2024/25) |
| Clubs / stadiums / participation | 120 identities / 113 / 120 |
| Club profiles (at 6.1 close) | **0** — repaired in 6.1.1 |
| OpenFootball PL fixtures | 380 inserted; scores 380 |
| Storage Δ | ~1.96 MiB |
| Evidence | `docs/ops/phase61-import-evidence.json` |

Current provider seasons observed: most FD leagues **2026/27**; BSA/SPL **2026**; historical OF **2024/25**. Kickoffs stored with `kickoff_precision=date` (OF also publishes `time` — deferred enhancement).

### Phase 6.1.1 club profile repair (complete)

- Permanent writer: club ingestion persists `core.teams` + `core.club_profiles` (transactional when `sql` provided).
- Engine content-hash unchanged still invokes club/team writers so missing dependents can be repaired.
- Repair CLI: `npm run db:phase611-repair-club-profiles -- --target=primary|--test` (dry-run default; `--execute` for apply).
- Production repair inserted **120** profiles (website 116, stadium link 116, city 0) with **0** new API requests.
- Saudi Pro League still has **0** participation rows (no additional import in 6.1.1).
- Evidence: `docs/ops/phase611-repair-evidence.json`.

### Phase 6.2 preparation (no live APIs / no production writes yet)

- Restore-verified `phase611-post-repair.dump` → `football_hub_phase611_restore`
- Historical PL 2024/25 participation dry-run: 16 missing rows derived from 380 matches
- Session registry warm + stadium slug cache; transactional `batchInsertClubsWithProfiles`
- Explicit DB target clients (`src/lib/db/target-client.ts`) to reduce env-mutation routing risk
- Planning evidence: `docs/ops/phase62-planning-evidence.json`

## Planned (Phase 6.2+ after owner auth)

- Apply historical participation repair; Saudi + confirmed secondary league imports
- Continuous sync workers in `workers/` (adaptive intervals) — not in 6.2 prep
- Standings/transfers writers after additive UNIQUE migrations
- Exact kickoff times when providers supply them

## Phase 6.3C.4C

Initial 30-club player collection **closed**. Historical path: `bulkPersistMatches`. Phase **6.4B** added 5599 secondary-league matches (NL/PT/AT 2021–26; BE/SCO/TR 2024–26 where files exist). Phase **6.4C** added 2372 Brazilian and Saudi matches. Phase **6.4D.1-R** added 452 cached UEFA Champions League main-draw matches. Phase **6.4D.1-F** attached four retained Football-Data.org club ids and inserted the 51 fixtures those ids had deferred. A completed season checkpoint is annotated so it is not read as full source coverage. Missing FT scores stay null. Kickoff display contract: `src/lib/football/kickoff-display.ts`. Derived stats remain unofficial (`split_stage_rules_not_applied`) and apply to any competition season with verified finished scores.

## Current-season synchronization

`npm run football:sync` requests Football-Data.org results for one verified free-list competition at a time. The first production request, `football_data:PL:results:2026-11-27:2026-12-25`, stored 30 Premier League 2026/27 matches. One retained response stays under gitignored `.tmp/` and is not a permanent copy of every poll. The offline replay added no rows. Evidence is `docs/ops/football-sync-capacity.json` and `docs/ops/football-sync-backup-evidence.json`.

## Stored coverage (read on 2026-12-11, no provider request)

| Dataset | Frontend | Collector | Stored rows |
| --- | --- | --- | --- |
| Current-season fixtures | Matches and calendar | `football:sync`, dry-run unless approved | 30 Premier League 2026/27 fixtures inside 17,817 matches |
| Live scores | Hidden when no live row is stored | Not running | No separate live feed |
| Official standings | Calculated tables are labeled calculated | Writer exists; not run for this inventory | 0 `statistics.standings` |
| Match events | Unavailable state | Not run | 0 |
| Lineups | Unavailable state | Not run | 0 |
| Player statistics | Unavailable, not shown as zero | Not run | 0 `player_season_statistics` |
| Coach statistics | Unavailable | Not run | 0 `coach_season_statistics` |
| Transfers | Directory, homepage section hidden | Dry-run | 0 |
| News | Empty state | Sources registered and disabled | No article table |
| Legends | Empty state | No collector | 0 milestones |
| Awards | Empty state | No collector | 0 |
| Trophies | Empty state | Planned, not called | 0 |
| Rivalries | Head-to-head from stored matches | No designation collector | 0 |
| Club crests | Placeholder | Not collected | 0 entity-media links |
| Competition logos | Placeholder | Not collected | 0 entity-media links |
| Player portraits | Verified asset or placeholder | Closed recovery batches | 60 entity-media links |
| Coach portraits | Placeholder | Not collected | 0 |
| Stadium photographs | Placeholder | Not collected | 0 |
| National emblems | Verified asset | Closed | 11 entity-media links |

Also stored: 404 clubs, 66 national teams, 951 players, 68 coaches, 224 stadiums, 17,091 finished matches. No collection command was started for this reading.

## Phase 15B job controls

`/admin/jobs` previews a dry-run plan for an allowlisted workload. News and live scores stay unsupported or disabled. Estimates are planning figures, not guaranteed request counts or coverage. Production queue, cancel, resume, and retry buttons do not write. Schedule checks reject intervals under five minutes, unknown quota, unknown permission, and estimates above a known daily allowance. No scheduler process is enabled.

## Phase 15C review

`/admin/coverage` reads these stored counts and shows a percentage only when the denominator is a stored set. `/admin/media` lists stored assets and a dry-run media plan. It does not upload, replace, or delete objects. Automatic identity discovery is not a collection mode.
