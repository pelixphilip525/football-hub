# Database architecture

## Principles

- Provider-independent schema with canonical UUIDs
- One Neon project (`neondb`) + logical PostgreSQL schemas
- Extend Phase 2 tables; never rewrite `drizzle/0000_phase2_schemas.sql`
- Pooled `DATABASE_URL` for app queries; `DATABASE_DIRECT_URL` for migrations
- Nullable metrics — never coerce unknown stats to zero
- Monetary amounts use `numeric(14,2)` + currency code
- High-volume identity columns use PostgreSQL `bigint` with Drizzle `mode: "bigint"` (never `Number()`)
- Competition identity is country/association-qualified (Phase 6.3A); presentation slugs may differ from registry canonical keys
- Players/coaches/memberships/appointments use existing `core` tables — no migration 0002
- Phase 6.3B production counts (post-import): 228 players, 13 coaches, 228 observation-dated memberships (`competition_season_id` null), 13 appointments, 14 countries; matches/scores still 380/380; open conflicts still 2
- Phase 6.3C.1: `phase63b-post-import.dump` restore-verified into `football_hub_phase63b_restore` (`backupRecoverable=true`). German Bundesliga still incorrectly `country_id=AT` (correction planned, not applied). Multi-row player path: `bulkPersistPlayers`
- Phase 6.3C.4C production: 951 players, 68 coaches, 237 clubs, 380 matches; DOB 352; player nationalities 300; positions 944 (7 missing); `bulkPersistMatches` added without a schema migration (`kickoff_precision` already exists)
- Phase 6.4B: secondary European history imported (matches **14507**, FT **13781**, clubs **355**, competition_seasons **60**). Original 8908 match UUIDs preserved. `phase64a-historical.dump` restore-verified into `football_hub_phase64a_historical_restore`. `phase64b-secondary-history.dump` restore-verified in 6.4C into `football_hub_phase64c_restore`.
- Phase 6.4C: Brazilian and Saudi history imported (matches **16879**, verified FT **16153**, clubs **387**, competition_seasons **67**, core seasons **11**). `phase64c-brazil-saudi-history.dump` restore-verified in 6.4D.1 into `football_hub_phase64c_history_restore` (`backupRecoverable=true`).
- Phase 6.4D.1-F: four existing clubs received Football-Data.org mappings (Celtic 732, Royal Antwerp 1864, Girona 298, Club Brugge 851). The 51 deferred Champions League fixtures were inserted. Matches **17382**, verified FT **16656**, clubs **404**, participation **1286**, competition seasons **70**. Extra-time rows stay **9** and shootout rows stay **6**. `phase64d1-uefa-history.dump` is recoverable from `football_hub_phase64d1_uefa_restore`. `phase64d1f-uefa-finalized.dump` is uploaded and not recoverable until its own isolated restore.

## Connections

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Pooled Neon (runtime / primary) |
| `DATABASE_DIRECT_URL` | Direct Neon (primary migrations) |
| `TEST_DATABASE_URL` | Pooled URL for isolated Neon branch rehearsal (Phase 3.2) |
| `TEST_DATABASE_DIRECT_URL` | Direct URL for isolated branch migrations only |
| `TEST_NEON_BRANCH_NAME` | Expected branch name (default `phase3-migration-test`) |
| `NEON_STORAGE_BUDGET_BYTES` | Operational storage budget (default 1 GiB) |

### Phase 3.2 / 3.3 migration rehearsal

1. Owner creates Neon branch `phase3-migration-test` from **current primary** (same project — no new projects).
2. Set `TEST_DATABASE_URL` / `TEST_DATABASE_DIRECT_URL` without overwriting `DATABASE_*`.
3. `npm run db:phase32-preflight` — fail-closed identity + **clean Phase 2 baseline** (4 tables, history 1) + storage baseline.
4. `npm run db:phase32-migrate` — standard `drizzle-kit migrate` via `drizzle.config.rehearsal.ts` (TEST direct URL only). **No SQL fallback for production path.**
5. `npm run db:phase32-verify` — structure + hashes + storage after migrate.
6. `npm run db:phase32-integration` + remigrate + `db:check-generate`.
7. **Never** point rehearsal scripts at primary. Gate refuses when TEST host matches production.

Status: **Phase 3.4 complete** — primary (`ep-blue-frog`) has Phase 2 + Phase 3 applied. Isolated rehearsal branch `phase3-migration-test` (`ep-dark-tooth`) retained until owner deletes it.

Rehearsal notes:

- Phase 3.3 clean path: pre ≈ 8.3 MiB → post-migrate ≈ 11.6 MiB (empty football data).
- `0001` does not recreate Phase 2 UNIQUE constraint indexes (required for standard migrate).
- `db:phase32-apply` is recovery-only (used in 3.2; **not** the approved primary path).

## Logical schemas

`core` · `matches` · `statistics` · `history` · `ingestion` · `system` · `app`

## Migrations

| File | Purpose | Apply status |
| --- | --- | --- |
| `drizzle/0000_phase2_schemas.sql` | Foundation schemas + 4 tables | **Applied** (immutable) |
| `drizzle/0001_phase3_football_schema.sql` | Additive Phase 3 football model (74 new tables) | **Applied on primary** (2026-12-01, Phase 3.4) |

### Incremental generate workflow (Phase 3.1)

**Root cause of earlier recreate-everything generates:** Phase 2 was a custom SQL bootstrap journaled as `0000_phase2_schemas` **without** `drizzle/meta/0000_snapshot.json`. The first Phase 3 `db:generate` therefore had no snapshot baseline and emitted CREATE TABLE for already-existing Phase 2 tables. One-time sanitization produced additive `0001_phase3_football_schema.sql` while keeping `0001_snapshot.json` as the full intended schema.

**Current reliable workflow:**

1. Edit TypeScript schemas under `src/lib/db/schema/`.
2. Run `npm run db:generate` — diffs against **`drizzle/meta/0001_snapshot.json`** only.
3. A no-change schema must print `No schema changes, nothing to migrate` (verified by `npm run db:check-generate` in an isolated `.tmp` workspace).
4. Do **not** use `drizzle-kit push`.
5. Do **not** modify applied `0000_phase2_schemas.sql` or its history hash.
6. `npm run db:sanitize-phase3` is a **one-time bootstrap** helper only — not part of routine generates.
7. Applied `0001` SQL uses exact `CREATE TABLE` / `CREATE INDEX` (no `IF NOT EXISTS`) so drift stays visible. Phase 2 extensions keep `ADD COLUMN IF NOT EXISTS`.

```bash
npm run db:generate        # incremental from 0001_snapshot
npm run db:check-generate  # isolated no-change proof
npm run db:migrate         # standard drizzle-kit (primary uses DATABASE_DIRECT_URL)
npm run db:verify          # Phase 2 + Phase 3 applied on primary
```

Primary post-migrate inventory (Phase 3.4): **78** tables · **197** indexes · **114** FKs · **84** PK/UNIQUE · **449** CHECKs. Storage ≈ 8.3 MiB → ≈ 11.6 MiB.

## Entity identity

- `core.entity_registry` is the canonical identity hub (extended with slug/status/metadata/merge pointer)
- Domain tables (`teams`, `players`, …) reference `entity_registry.id` with explicit `ON DELETE` policies
- `ingestion.external_entity_ids` unique on `(provider_code, entity_kind, external_id)` and FK to registry
- Conflicting provider maps throw for review (`data_conflicts` / merges) — no silent remaps
- Never merge players by name alone

## Shared team model

`core.teams.team_kind` ∈ (`club`,`national`) with `club_profiles` / `national_team_profiles`. A national profile stores `fifa_code` and `association_name`. `country_id` stays null when the football association is not an ISO country, including England, Scotland, Wales and Northern Ireland. No successor-link column exists, so historical associations are not collapsed automatically.

## Temporal membership

`core.player_season_memberships` stores career/squad history. Current club = rows with `end_date IS NULL`. Transfers must close prior rows, not overwrite history.

## High-volume tables

`matches.match_events`, `match_lineup_players`, `match_status_history`, `statistics.*_match_statistics` use `bigint identity` PKs (`mode: "bigint"`). Serialize with `src/lib/db/bigint.ts` helpers for JSON.

**Future partition candidates (not applied):** `match_events`, `player_match_statistics`, `team_match_statistics`.

## Table inventory (Phase 3)

Modeled application tables: **78** (4 Phase 2 foundations extended + **74** new in `0001`).

### core
`entity_registry`, `confederations`, `regions`, `countries`, `seasons`, `competitions`, `competition_seasons`, `competition_stages`, `competition_groups`, `competition_participants`, `teams`, `team_names`, `club_profiles`, `national_team_profiles`, `stadiums`, `stadium_names`, `team_stadiums`, `players`, `player_nationalities`, `player_positions`, `player_season_memberships`, `coaches`, `coach_nationalities`, `coach_appointments`, `media_assets`, `entity_media`

### matches
`matches`, `match_scores`, `match_status_history`, `match_events`, `match_lineups`, `match_lineup_players`, `match_officials`, `match_coverage`

### statistics
`statistic_definitions`, `team_match_statistics`, `player_match_statistics`, `team_season_statistics`, `player_season_statistics`, `coach_season_statistics`, `standings`, `standing_rows`, `rankings`, `ranking_entries`

### history
`transfers`, `trophies`, `team_achievements`, `awards`, `award_winners`, `competition_champions`, `rivalries`, `historical_milestones`

### ingestion
`sync_checkpoints`, `providers`, `external_entity_ids`, `entity_aliases`, `source_provenance`, `provider_coverage`, `data_conflicts`, `entity_merges`, `import_batches`, `import_errors`

### system
`infrastructure_meta`, `api_quota_groups`, `api_credential_refs`, `api_usage_daily`, `rate_limit_windows`, `sync_jobs`, `job_runs`, `distributed_locks`, `storage_metrics`, `system_logs`

### app
`user_profiles`, `user_preferences`, `user_favorites`, `dream_xi_squads`, `dream_xi_picks`, `notification_preferences`

### Application migration `0002_phase14d_app_columns`

Applied on the isolated TEST branch `phase3-migration-test` (`ep-holy-rice-bimtgatl`). Not applied to production (`ep-blue-frog-bi1rmaxd` still has two Drizzle migrations). Production pages do not select or write `description`, `coach_id`, or `stadium_id`.

```sql
ALTER TABLE "app"."dream_xi_squads" ADD COLUMN "description" text;
ALTER TABLE "app"."user_favorites" ADD COLUMN "coach_id" uuid;
ALTER TABLE "app"."user_favorites" ADD COLUMN "stadium_id" uuid;
ALTER TABLE "app"."user_favorites" ADD CONSTRAINT "user_favorites_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "core"."coaches"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "app"."user_favorites" ADD CONSTRAINT "user_favorites_stadium_id_stadiums_id_fk" FOREIGN KEY ("stadium_id") REFERENCES "core"."stadiums"("id") ON DELETE cascade ON UPDATE no action;
CREATE UNIQUE INDEX "user_favorites_coach_unique" ON "app"."user_favorites" USING btree ("user_profile_id","coach_id");
CREATE UNIQUE INDEX "user_favorites_stadium_unique" ON "app"."user_favorites" USING btree ("user_profile_id","stadium_id");
ALTER TABLE "app"."user_favorites" ADD CONSTRAINT "user_favorites_one_entity_check" CHECK (((team_id is not null)::int + (player_id is not null)::int + (competition_id is not null)::int + (match_id is not null)::int + (coach_id is not null)::int + (stadium_id is not null)::int) = 1);
```

TEST database size moved from 26,116,096 bytes to 26,148,864 bytes when the migration was applied. A later read on 2026-12-12 reported 26,796,032 bytes. Existing favorite rows had exactly one entity id, so the check applied. A rolled-back TEST transaction stored a Dream XI description, a coach favorite, and a stadium favorite, rejected a duplicate coach favorite (`23505`), a missing coach (`23503`), and a row with two entity ids (`23514`), and left another profile's favorites empty.

`npm run db:phase32-migrate` invokes `drizzle-kit migrate` against `TEST_DATABASE_DIRECT_URL`. On Windows that command crashed with `UV_HANDLE_CLOSING` and exit code -1073740791 before the migration committed. The statements and the hash were then applied in one TEST transaction. The hash is the SHA-256 of `drizzle/0002_phase14d_app_columns.sql`: `73ca31325ccdfceaebaf31960201010ff424e98e22ff1d9a45ba140e63a83625`. A read-only check on 2026-12-12 found that hash as the third TEST migration. On 2026-12-12, after the clean local restore and a 403-test suite, `npm run db:migrate` applied `0002` and `0003` on production. Production now has four hashes. `app.user_favorites` still has 0 rows and 0 rows that fail the expanded exactly-one check. After any Windows crash, read `drizzle.__drizzle_migrations` before retrying so a committed migration is not applied twice.

### Phase 3.1 table review notes

Kept intentionally for upcoming phases (may stay empty until used): ingestion conflict/merge tables, system quota/job/lock tables, history awards/rivalries/milestones, dream XI, rankings. No redundant duplicate stats tables identified beyond match-level vs season-level summaries (both required). JSONB limited to rules/metadata/provenance payloads — not primary fact storage.

### Credential / quota schema note

`system.api_credential_refs` + `api_quota_groups` already support dynamic credentials: env-var references only, `is_enabled`, `health`, provider- and account-level groups via `shared_allowance`. Adding keys does **not** require schema or migration changes.

Phase 15B did not persist schedules. `drizzle/0003_phase16a2_operations.sql` now creates `system.collection_schedules` with a unique name, a competition foreign key, a minimum frequency of 5 minutes, a non-negative budget, and concurrency from 1 to 4. New rows default to disabled. It is applied on TEST only.

Phase 4 engine also uses `api_usage_daily`, `rate_limit_windows`, `sync_jobs`, `job_runs`, and `distributed_locks` for reservation, rate windows, job leases, and idempotency locks. **No Phase 4 migration** was applied. Credential cooldown and last-success timestamps are columns on `system.api_credential_refs` in migration 0003, applied on TEST only. A durable reservation ledger remains deferred.

Phase 15C uses existing `media_assets`, `entity_media`, `data_conflicts`, and `entity_merges`. No new table was required for the read-only review. Media assets have no separate author or license-URL column. A durable media-collection checkpoint table does not exist; the collection checkpoint remains an in-memory object. The schedule table above remains unapplied. Production migration `0002_phase14d_app_columns` remains unapplied.

On 2026-12-12, `npm run db:phase32-migrate` applied `0003_phase16a2_operations` on TEST with standard `drizzle-kit migrate` and exit 0. The earlier `UV_HANDLE_CLOSING` crash did not reproduce. That crash comes from the migrate spinner's `setInterval` during process shutdown and, on the earlier attempt, happened before the transaction committed. Do not insert a journal row by hand after a crash. Read `drizzle.__drizzle_migrations` first. Drizzle applies every journal entry whose `when` is newer than the latest stored `created_at`, inside one transaction, then stores the SHA-256 of each file. Production now has all four hashes. The apply grew SQL size by 188,416 bytes, from 59,219,968 to 59,408,384. Foreign keys are 117. Collection schedules remain empty and disabled.

`0003` adds `history.news_articles` with unique source URL and source/title/date indexes, `system.admin_audit` with a UUID actor check and a secret-text check, author and license URL columns on `core.media_assets`, and cooldown columns on `system.api_credential_refs`. Media resume uses the existing `ingestion.sync_checkpoints` table. Provider requests stay in `api_usage_daily`, `rate_limit_windows`, `job_runs`, and `source_provenance`; no per-request journal was added. Audit rows store an actor, action, and target only. There is no automatic purge. The file hash is `0a6cd528d7b87175cffb8af89cec9a675d92cb153958c6bf11752bce62b4ea73`. Empty TEST relations measured 73,728, 49,152, and 65,536 bytes. Production SQL size after `0002` and `0003` is 59,408,384 bytes. Phase 16A.2-R reads those tables and columns. Disabled schedule writes are accepted only when the process direct URL host equals the TEST host. Production schedule creation stays refused. News reads return an empty list. Future administrator changes write `system.admin_audit` only when the list changes.

## ER overview

```mermaid
erDiagram
  entity_registry ||--o| teams : canonical
  entity_registry ||--o| players : canonical
  competitions ||--o{ competition_seasons : has
  competition_seasons ||--o{ matches : schedules
  teams ||--o{ matches : home_away
  matches ||--o{ match_events : contains
  players ||--o{ player_season_memberships : temporal
  external_entity_ids }o--|| entity_registry : maps
  user_profiles ||--o{ user_favorites : owns
```

## Indexing strategy

- Matches: `(kickoff_at, status)`, home/away team + kickoff, competition_season + kickoff, partial live/scheduled
- Memberships: `(player_id, start_date)`, open-ended partial index
- Events: `(match_id, event_key)` unique; `(match_id, sequence)` indexed (ordering, not globally unique)
- Provider map: unique `(provider, kind, external_id)`
- Jobs: `(status, next_run_at)` + partial open statuses

Phase 3 migration index count: **116**. Foreign keys added: **114**.

## Storage budget gates

Configurable via `NEON_STORAGE_BUDGET_BYTES` (default 1 GiB). Evaluated by `src/lib/db/storage-budget.ts`:

| Usage | Level | Effect (planning only) |
| --- | --- | --- |
| ≥ 60% | informational | Log / surface metrics |
| ≥ 75% | warning | Warn operators |
| ≥ 85% | restrict bulk | Block optional bulk imports |
| ≥ 90% | stop nonessential | Stop nonessential ingestion |

No automatic deletion. No additional Neon projects. No paid infrastructure.

## Backup / restore (Phase 5.2 / 5.3)

- Neon primary is **PostgreSQL 18.7** — client tools **18.4** verified compatible.
- Recoverable backup: custom format (`-Fc`), `--no-owner --no-acl`, schemas `app,core,matches,statistics,history,ingestion,system,drizzle`.
- Commands: `npm run db:phase52-pg-tools`, `npm run db:phase52-backup-prepare`, `npm run db:phase53-restore-verify`.
- Env (restore): `RESTORE_NEON_BRANCH_NAME`, `RESTORE_DATABASE_DIRECT_URL` (admin/`neondb` on restore branch), `RESTORE_DATABASE_NAME=football_hub_restore_verify`.
- Fail-closed gate: `assertRestoreTargetGate()` compares host fingerprints against primary and `phase3-migration-test`; refuses populated targets.
- Phase 5.3: primary dump restored into empty `football_hub_restore_verify` on branch `phase53-restore-verify`. Evidence: `docs/ops/phase53-restore-evidence.json` (`backupRecoverable=true`).
- Phase 6.1: first real football rows on primary (12 countries, 7 competitions, 120 club identities, 380 PL 2024/25 matches). Evidence: `docs/ops/phase61-import-evidence.json`.
- Phase 6.1.1: repaired `core.club_profiles` (120 rows; website/stadium coverage 116). Club writers now persist team + profile; hash-unchanged engine paths still ensure missing dependents. Evidence: `docs/ops/phase611-repair-evidence.json`.
- Phase 6.2: `phase611-post-repair.dump` restore-verified into `football_hub_phase611_restore` (`backupRecoverable=true`). Explicit target clients in `src/lib/db/target-client.ts`. Historical PL participation gap: 16 missing rows (dry-run only).
- Proposed additive UNIQUE on `system.rate_limit_windows` — see `drizzle/proposals/0002_rate_limit_windows_unique.md` (not applied).

## Hot / cold archive strategy (design only)

1. Keep hot seasons in Postgres
2. Export cold seasons to private R2 Parquet (`football-hub-history`) with checksums
3. Verify read-back + restore drill before deleting Postgres rows
4. Never auto-delete; never store binaries in Postgres

## Identity convention

- Canonical provider maps attach to `core.entity_registry.id` via `ingestion.external_entity_ids`.
- `matches.matches.id` is the match row primary key (UUID). When a match also has a registry row, **registry UUID and match UUID are intentional equals** — do not introduce a second match identity.

## Repositories

Server-only modules under `src/lib/db/repositories/`. Match listing uses SQL-level filters (home/away/either team, competition, season, status/window, date range) with keyset pagination on `(kickoff_at ASC NULLS LAST, id ASC)` before `LIMIT`. Scoped lists are hard-bounded.
