# Architecture decisions

Format: short ADR-style entries. Newest first.

## ADR-058 — Phase 6.5B.1 stores official Commons thumbnails without calling them original files

- **Date:** 2026-12-04
- **Status:** Accepted
- **Decision:** Require the four Phase 6.5B.1 tokens and reject earlier tokens. Download the `thumburl` returned by Commons `imageinfo` when it is HTTPS on `commons.wikimedia.org`, `upload.wikimedia.org`, or `thumb.wikimedia.org` and the path names the same file. Do not guess a thumbnail URL. Keep the 2,000,000-byte streamed limit. Leave `originalSha256` null unless the original file itself was downloaded. Record the provider SHA1 separately from the thumbnail SHA-256 and the optimized WebP SHA-256.
- **Consequences:** Seven oversized portraits and 14 further portraits were stored. Twenty-nine mappings were added. The isolated restore passed, so the Phase 6.5B.1 dump is recoverable as database metadata. The dump still does not contain image bytes.

## ADR-057 — Phase 6.5B accepts a player only with a day-precision birth date and one independent attribute

- **Date:** 2026-12-04
- **Status:** Accepted
- **Decision:** Require the three Phase 6.5B tokens and reject earlier phase tokens. Add a Wikidata player mapping only for one human association-football player whose name is compatible, whose birth date matches to the day, and who has one more match among nationality, birthplace, or dated club history. Do not accept a name, a club, a nationality, a birth year, or a surname alone. Do not crop a group photograph. Keep originals above 2,000,000 bytes out of storage. Leave the new dump `backupRecoverable=false`.
- **Consequences:** Thirteen mappings and three portraits were stored. Seven permitted files were too large. 919 eligible players were not queried. Football scores, clubs, and player profile fields are unchanged. No restore database was created.

## ADR-056 — Phase 6.5A.1 resolves branding identity from corroborating evidence

- **Date:** 2026-12-04
- **Status:** Accepted
- **Decision:** Require the four Phase 6.5A.1 tokens and reject Phase 6.5A tokens. Add Wikidata mappings only for `verified_exact` or `verified_composite` decisions. A name, a country, a city, a stadium, or a shared website host cannot accept an entity alone. Do not use a property until its English label matches the expected definition. Keep P3205 excluded. Do not restore the branding dump without a fresh console reading and a passing stress projection.
- **Consequences:** No new mapping or logo was stored. The 11 emblems stay. Club and competition coverage stays uncollected. After the owner supplied a fresh console reading, the branding dump was restored and `backupRecoverable` is true. Player photographs remain a separate phase.

## ADR-055 — Phase 6.5A stores only individually licensed emblems that resolve without a name match

- **Date:** 2026-12-04
- **Status:** Accepted
- **Decision:** Require `OWNER_PHASE65A_MEDIA_OK` and `OWNER_PHASE65A_IMPORT_OK`. Reject the 6.4E tokens. Keep extended license evidence in `ingestion.source_provenance.payload` and the display fields on `core.media_assets`. Do not add a migration. Resolve crests through a verified external id or a FIFA code that selects exactly one men's national team. Do not match by display name. Do not store a country flag as an emblem. Convert permitted files to WebP inside 512 pixels. Leave the new database dump `backupRecoverable=false`.
- **Consequences:** Eleven national emblems are in `football-hub-media` and linked to existing teams. Club and competition branding stays uncollected. Player photographs are not in this phase.

## ADR-054 — Phase 6.4E audits production and calculates statistics without writing them

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Require `OWNER_PHASE64E_AUDIT_OK` and reject 6.4D.3A and 6.4D.2C.2 tokens. Read production football data in a read-only transaction. Calculate league tables from regulation scores in `src/lib/statistics/`. Keep the existing extra-time-coalesced SQL for its current callers. Do not materialize standings, correct scores, repair midnight kickoffs, merge Saudi seasons, delete provenance, or request another football source. Leave Phase 6.4D.3B deferred.
- **Consequences:** Production stays at 17,787 matches and 58,662,912 SQL bytes. Derived standings are labeled unofficial. Frontend modules that need lineups, events, player statistics, transfers, or live scores stay not collected.

## ADR-053 — Phase 6.4D.3A verifies the Copa América dump and does not import club competitions

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Require `OWNER_PHASE64D3A_API_OK` and `OWNER_PHASE64D3A_RESTORE_OK`. Reject 6.4D.2C.2 tokens. Restore only `phase64d2c2-copa-america-history.dump` into empty `football_hub_phase64d2c2_copa_america_restore` when the full-inventory 1.5× projection, including 5 MiB of TEST growth and a 75 MiB restore ceiling, fits under 1 decimal GB. Reuse the December 3 Console readings as same-day evidence, not as a live measurement. Do not retry a database write or transaction after a dropped connection. Do not import Europa League, Conference League, Libertadores, Sudamericana, Club World Cup, King's Cup, Super Cup, or AFC Champions League Elite in this phase.
- **Consequences:** The Copa América dump is recoverable. Production stays at 17,787 matches. Candidate club files that are licensed CC0 remain partial because club identities are unresolved. No production import batch is proposed.

## ADR-052 — Phase 6.4D.2C.2-R accepts the December 3 Console readings and imports Copa América

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Treat the owner Billing and Branches screenshots as the current Gate F evidence under ADR-040, ADR-041, and the 6.4D.1-R resume. Record the billing period, project-wide billable storage, and child-branch storage as unavailable. Do not treat 82.78 MB as project-wide storage or a storage dash as zero. Count only the unused part of the TEST SQL ceiling after the rehearsal. Run live database and R2 tests one file at a time, with a timeout longer than the database connect timeout, and retry once only for a classified connection failure. Then import Copa América 2021 before 2024. Leave the new dump `backupRecoverable=false`.
- **Consequences:** Production gained 60 matches, one competition, one new core season, and four national teams. Primary SQL grew by 172,032 bytes. The private dump checksum is `cce3d3feecf914a1ddfe70673009ad582984a94b535b276584b2c3882014bc1a`. The quality backlog was not corrected.

## ADR-051 — Phase 6.4D.2C.2 prepares Copa América and stops without fresh Console evidence

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Require the 6.4D.2C.2 API and import tokens plus backup dump and upload approval. Reject earlier tokens. Pin `openfootball/copa-america` and read that revision's own license. Reuse the retained 2021 file. Retrieve only `2024--usa/copa.txt`. Treat a tied `pen.` line as a direct shootout. Treat `1-0 a.e.t. (0-0)` as regulation 0–0 and cumulative extra time 1–0. Do not write production football rows while current Neon Console plan, storage, compute, branch count, and expiration readings are missing.
- **Consequences:** Both editions classify as verified complete. TEST received 60 matches and four national teams. Production stays at 17,727 matches. No new backup was created. The previous international dump remains recoverable.

## ADR-050 — Phase 6.4D.2C.1-R drops four named restore copies and then verifies the international dump

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Require three new tokens: cleanup, restore, and parser. Reject every earlier token. Drop only the four named restore databases after each private dump has been downloaded and hashed, and only when that database has no active connection. Then restore `phase64d2b-international-history.dump` into one new empty database if the full-inventory 1.5× projection fits under 1 decimal GB. Keep the previous verified restore. Correct minimum reclamation to the unstressed gap `max(0, projected − floor(limit / 1.5))`. Parse a tied `pen.` parenthetical as regulation plus a separate shootout, with extra time left null.
- **Consequences:** 178,503,680 SQL bytes were reclaimed from the four databases. That figure is not Neon billable storage. `backupRecoverable` is true for the international dump. Copa América 2021 can be normalized from the retained file and is not imported. Fresh Neon Console compute and branch readings are still absent.

## ADR-049 — Phase 6.4D.2C.1 stops the international restore when the full inventory fails the 1.5× gate

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Require `OWNER_PHASE64D2C1_RESTORE_OK` and `OWNER_PHASE64D2C1_AUDIT_OK`. Do not accept earlier tokens. Project capacity as inventory plus authorized TEST growth plus the projected restore, then apply a 1.5 stress multiplier against 1,000,000,000 bytes. Do not stress only the growth ceilings. Do not create `football_hub_phase64d2b_international_restore` while the stressed reserve is negative. Do not drop databases under the restore or audit tokens.
- **Consequences:** The dump checksum matches and `backupRecoverable` stays false. Measured reclaimable SQL on the four older verified copies is 178,503,680 bytes. A future cleanup approval must name those databases exactly. Copa América is not imported. A stored `is_neutral_venue=false` remains unknown when the source did not declare neutrality.

## ADR-048 — Phase 6.4D.2B imports six OpenFootball tournament editions

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Require the 6.4D.2B API and import tokens plus backup dump and upload approval. Do not accept 6.4D.2A tokens. Import FIFA World Cup 2014, 2018 and 2022 and UEFA Euro 2016, 2020 and 2024 from the CC0 OpenFootball files only. Keep Euro 2020 as edition 2020. Leave a regulation score null when the file does not state it. Do not create a restore database for the previous recoverable dump or for the new dump.
- **Consequences:** 345 matches and 62 national teams are stored. Primary SQL grew by 1,064,960 bytes. `phase64d2b-international-history.dump` is uploaded and not recoverable until its own isolated restore. Copa América and the Nations League remain unimported.

## ADR-047 — Phase 6.4D.2A verifies national-team identity and international datasets without production import

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Require `OWNER_PHASE64D2A_API_OK` and `OWNER_PHASE64D2A_RESTORE_OK`. Do not accept earlier tokens. Restore only `phase64d1f-uefa-finalized.dump` into empty `football_hub_phase64d1f_finalized_restore`. Represent a national team as `team_kind = national` with `national_team_profiles.fifa_code` and `association_name`. England, Scotland, Wales and Northern Ireland are separate associations and are not ISO country codes or a United Kingdom team. Historical associations are not collapsed into successors. An identical identity-mapping replay skips redundant provenance. No schema migration and no production international import.
- **Consequences:** The finalized dump is recoverable. Potential reclaimable SQL on older verified restore copies is 178,503,680 bytes and was not dropped. OpenFootball CC0 files and the Football-Data.org Euro 2024 count are the verified inputs for a later 6.4D.2B plan. UEFA Nations League remains unverified.

## ADR-046 — Phase 6.4D.1-F attaches four Football-Data.org club mappings and finalizes deferred Champions League fixtures

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Require the 6.4D.1-F approval tokens. Do not accept 6.4D.1 tokens. Identity approval may attach FD 732, 1864, 298, and 851 to the existing Celtic, Royal Antwerp, Girona, and Club Brugge rows when retained evidence agrees. It does not authorize a merge, a remap, a new club, or a country-row change. Celtic stays on the stored GB country row because Scottish Premiership participation plus the OpenFootball SCO tag identify it. Restore `phase64d1-uefa-history.dump` into empty `football_hub_phase64d1_uefa_restore` before production writes. A completed season checkpoint is not proof that every source fixture was stored. Finalize the 51 deferred fixtures through the existing bulk match writer and a separate finalization checkpoint.
- **Consequences:** 51 matches were inserted. Champions League coverage is 125 / 189 / 189. Production is 17,382 matches and 16,656 verified regulation scores. Clubs stay 404. The prior 6.4D.1 dump is recoverable. `phase64d1f-uefa-finalized.dump` is uploaded and not recoverable until its own isolated restore. National-team import remains unexecuted.

## ADR-045 — Phase 6.4D.1-R imports cached Champions League main draws

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Pass Gate F for this resume from the owner Console readings (3.65 CU-hours displayed, 96.35 estimated remaining) plus a refreshed SQL inventory of 442,908,672 bytes. A 1.5× stress of that inventory still leaves reserve under the 1 GB planning limit. Do not treat the production 75.3 MB reading as project-wide storage. Import only the three cached Champions League main draws, with no new provider requests. Reuse a club only by its existing Football-Data.org id. If the same normalized name already exists without that id, defer the club and its matches instead of merging or creating a duplicate. Store regulation, extra-time, and penalty scores separately. Leave the new dump `backupRecoverable=false` until its own isolated restore.
- **Consequences:** 452 matches, 17 clubs, and one continental competition were written. 51 matches stay deferred. Europa League and Conference League remain uncollected. The Phase 6.4C dump stays the last restore-verified backup.

## ADR-044 — Phase 6.4D.1 stops before UEFA import without current compute evidence

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Restore-verify `phase64c-brazil-saudi-history.dump` before any continental import. Represent UEFA competitions with a null country and the existing confederation, stage, round, neutral-venue, and extra-time/penalty columns. Do not store a penalty shootout's `fullTime` value as the match score. Do not pass Gate F from the December 2 compute snapshot. Do not import Europa League or Conference League when they are absent from the Football-Data.org competition list.
- **Consequences:** The 6.4C dump is recoverable from `football_hub_phase64c_history_restore`. No UEFA matches were written. Production import waits on current Console compute and project storage.

## ADR-043 — Phase 6.4C Brazil and Saudi history; prior tokens do not carry forward

- **Date:** 2026-12-03
- **Status:** Accepted
- **Decision:** Require `OWNER_PHASE64C_API_OK` and `OWNER_PHASE64C_IMPORT_OK`. Reject 6.4A/6.4B tokens. Import approval does not authorize kickoff repair, European result reconciliation, European round backfill, coach correction, or stadium conflict resolution. Restore the 6.4B dump into a new empty database before production writes. Reuse Brasileirão `campeonato-brasileiro-s-rie-a` and active Saudi `pro-league` (AF 307 only). Map Saudi provider seasons from observed fixture year spans. Persist source round text on new rows via existing `round_name`. Leave the partial preferred restore database in place.
- **Consequences:** 2372 matches imported. Brazil 2021 and Saudi 2021–22 / 2025–26 stay unsupported on the free plans used. 726 European fixtures remain without verified FT. `phase64c-brazil-saudi-history.dump` is uploaded and not recoverable until its own isolated restore. Phase 6.4D is a source plan only.

## ADR-042 — Phase 6.4B secondary history; kickoff repair is a dedicated token

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decision:** Restore-verify `phase64a-historical.dump` into `football_hub_phase64a_historical_restore` before secondary imports. Import OpenFootball nl.1/pt.1/at.1/be.1/sco.1/tr.1 only where the pinned tree contains the file. Do not infer kickoff-precision repair from 6.4B import approval. Do not convert missing FT scores to 0–0. Display midnight/`date` kickoffs without a confirmed time (`formatMatchKickoff`).
- **Consequences:** 5599 secondary matches imported; 134 Big-5 2025–26 score gaps remain source coverage; 380 PL midnight labels deferred; 6.4B dump not recoverable until isolated restore.

## ADR-041 — Phase 6.4A-R2 historical import under owner Free Plan evidence

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decision:** Pass Gate F using owner Neon Console Free Plan limits (1 GB / 100 CU-hours / 10 branches) plus measured SQL inventory, without treating 42.28 MB production Console storage as project-wide. Import OpenFootball date-only fixtures with `kickoff_precision=date`. Treat existing 380 exact+midnight PL 2024/25 rows as identity-equivalent for date imports via provider IDs and a midnight-date bucket; do not rewrite those 380 rows without a separate repair approval. Do not create/delete Neon branches. New `phase64a-historical.dump` is not recoverable until its own isolated restore.
- **Consequences:** 8528 historical matches imported; 380 existing unchanged; +45 clubs/profiles; remaining HTTP budget 7. Child branches still expire in ~13–14 days.

## ADR-040 — Gate F requires Neon plan limits, not primary database size

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decision:** Do not pass storage/compute Gate F from `pg_database_size` on primary alone. Sum measured sizes on known endpoints (~253–268 MiB including restore DBs) against the 1 GiB *planning* budget is not a substitute for Console storage/compute limits. TEST recovered on owner-updated `ep-holy-rice-bimtgatl`, distinct from primary; prior `ep-dark-tooth` 28P01 root cause remains unproven. Payload SHA-256 is required before production historical import (Gate E).
- **Consequences:** 6.4A-R completed TEST recovery, 192 tests, bulk benchmarks, and PL replay, then stopped before production writes.

## ADR-039 — Phase 6.4A fail-closed historical import; TEST 28P01 is not bypassable

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decision:** Production historical match writes require Gates A–G. TEST `28P01` on `ep-dark-tooth-bi64z5tf` is not treated as transient and is not retried. Do not copy primary URLs into TEST, and do not rotate the shared `neondb_owner` password while primary still authenticates. Restore dumps into a **new empty** database using `CREATE DATABASE … TEMPLATE template0` (Neon `CREATE DATABASE` otherwise cloned a non-empty restore). Mark a backup recoverable only when football counts **and** foreign keys restore. Do not DROP incomplete restore databases.
- **Consequences:** Phase 6.4A restored `phase63c4c-post-enrich.dump` into `football_hub_phase64a_restore_b` (`backupRecoverable=true`) and stopped before production historical imports. Resume after the owner supplies working TEST branch connection strings.

## ADR-038 — FD daily_limit is internal safety budget; bulk multi-row path

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decision:** Treat Football-Data.org SqlStore daily limit as an internal conservative safety budget, not a verified provider daily quota (in-repo provider signal remains ~10/min). Phase 6.3C.2 set production/code `daily_limit=100` under `OWNER_PHASE63C1_QUOTA_CONFIG_OK` without counter resets or key rotation. Adopt `bulkPersistPlayers` / `bulkEnrichPlayers` (prefetch + multi-row `unnest`) for high-volume player persistence; do not describe single-row loops inside one transaction as true bulk. German/Austrian registry keys use implemented `buildCompetitionIdentity` country-qualified forms without guessed association codes (DFB/OEFB).
- **Consequences:** Phase 6.3C.1 measured ≥8.8 players/s on TEST for n=100; Phase 6.3C.2 production enrich ~26 players/s and Al Nassr insert ~7.6 players/s; Phase 6.3C.3A reused `bulkPersistPlayers` for 12 clubs (+387 players); Phase 6.3C.3B reused it for 10 clubs (+305 players; representative persist 6.7–15.3 players/s). Phase 6.3C.4A reused `bulkEnrichPlayers` for 64 exact-ID biography updates (4 SQL round trips per club; AF free plan `paging.total=1`). Phase 6.3C.4B reused it for 17 additional bios (Group A live 2024; Group B cache; AF 2025 free-plan restricted). Phase 6.3C.4C closed the 30-club player milestone with 211 retained-FD + Tottenham AF bios (DOB 352/951). Failed persist must not complete enrichment checkpoints (`shouldCompleteEnrichmentCheckpoint`). `bulkPersistPlayers` now adds observation memberships for existing players matched by exact provider external ID. Coach appointments require full `YYYY-MM-DD`; Football-Data.org `YYYY-MM` contract starts are deferred, not invented as day-01. `bulkRepairPlayerPositions` inserts a primary position only when the player currently has none; seven FD `position=null` players remain an accepted optional-data gap. `bulkPersistMatches` is the historical import path (date-only kickoffs must not merge with timed fixtures).

## ADR-037 — Phase 6.3B observation-dated squads + AF fallback

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decision:** When a provider returns a current squad without a reliable competition season, persist memberships with the observation date and `competition_season_id = null` rather than attaching players to an inferred season. Prefer Football-Data.org team squads when SqlStore quota remains; on FD daily exhaustion, use API-Football `/players/squads` and `/coachs` after name-verifying team ID hints and writing verified club external mappings. Quarantine Al Nassr while AF competition conflict 307 is open. Do not auto-merge competition/stadium conflicts or invent nationality/DOB when the squad endpoint omits them.
- **Consequences:** Phase 6.3B imported 228 players / 13 coaches for seven EU clubs within 14 requests; richer player metadata and Saudi coverage wait for Phase 6.3C + conflict repairs under new approvals.

## ADR-036 — Country-qualified competition identity

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decision:** Competition canonical registry keys must include geography (country ISO2 and association when needed), competition type, gender, and name slug — never unqualified `competition:${slugify(name)}` alone. Presentation slugs may remain short for URLs when unique; collisions require country-qualified presentation slugs. Existing competition UUIDs are preserved; writers reuse legacy registry rows when present.
- **Consequences:** German vs Austrian Bundesliga cannot merge by display name; Saudi Pro League vs Scottish Premiership remain distinct; Phase 6.3A adds regression tests and a dry-run-only production correction plan.

## ADR-035 — Player merges require strong identity (never name-only)

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decision:** Player cross-provider merges follow exact external ID → verified cross-provider link → strong evidence (name+DOB[+nationality]) → indexed candidates → human review. Name-only matching is rejected. Coach appointments and player memberships are temporal; historical rows must not be treated as current without an open `end_date`.
- **Consequences:** Phase 6.3A implements production writers for `player`, `coach`, `player_membership`, and `coach_appointment` without authorizing live import.

## ADR-034 — Phase 6.2 restore DB + explicit target clients

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decision:** Verify `phase611-post-repair.dump` by restoring into a **new** empty database `football_hub_phase611_restore` on branch `phase53-restore-verify` (preserve `football_hub_restore_verify`). Prefer explicit per-target DB clients (`src/lib/db/target-client.ts`) over mutating global `DATABASE_*` env for dual-target operations. Mark backups recoverable only after independent restore of that exact object key/SHA.
- **Consequences:** Phase 6.2 preparation can prove recoverability without deleting prior restore DBs; TEST/primary isolation regression tests cover same-process dual handles.

## ADR-033 — Club profiles required with club team identities

- **Date:** 2026-12-02
- **Status:** Accepted
- **Decision:** Every club-type `core.teams` row must have a matching `core.club_profiles` row keyed by `teams.id`. Writers persist both (transactionally when postgres.js `sql` is available). Content-hash unchanged decisions still invoke club/team writers so missing dependents can be repaired. Metadata recovery uses cached provider payloads and stored `venue:{code}:{teamId}` external IDs only — no fabricated city/stadium links and no new API requests during repair.
- **Consequences:** Phase 6.1.1 repaired 120 production profiles; Saudi participation remains a separate import gap; versioned pre/post repair R2 dumps use distinct `--label` object keys.

## ADR-032 — Phase 6.1 controlled import budgets and targeting

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Phase 6.1 requires exact `OWNER_IMPORT_APPROVAL_TOKEN` match, ≤25 external requests including TEST, ≤1280 production ingestion records, durable SqlStore quotas, and TEST-before-primary sequencing. Retargeting databases must reset both `resetServerEnvCache()` and `resetDbCache()` so Drizzle does not keep writing to a cached primary URL. Match TX path must persist score columns (not empty `match_scores` rows).
- **Consequences:** Accidental primary writes from env-cache bugs are cleaned before re-run; OpenFootball PL 2024–25 fixtures land with date-precision kickoffs and FT/HT scores.

## ADR-031 — Isolated restore database on disposable Neon branch

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Verify backups by restoring into a newly created empty database `football_hub_restore_verify` on free branch `phase53-restore-verify`, never into primary or `phase3-migration-test`. Gate identity by host fingerprints plus expected branch/database names. Mark `backupRecoverable=true` only after successful `pg_restore --exit-on-error` and schema/migration/constraint/repository verification tied to the exact R2 object key and SHA-256.
- **Consequences:** Phase 6.1 preflight can pass the backup gate without a waiver; owner import approval remains a separate explicit token.

## ADR-030 — Backup recoverability gate before Phase 6.1

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Production import preflight requires verified `pg_dump` custom-format backup + isolated restore, or an **explicit** owner waiver token. Missing PG clients fail closed — never substitute incomplete SQL exports. R2 uploads to private `football-hub-backups` need separate owner approval.
- **Consequences:** Phase 6.1 cannot authorize silently when backups are unverified.

## ADR-029 — Rate-limit UNIQUE recommended, not mandatory for 6.1

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Keep primary on 0001 non-unique `rate_limit_windows` index while SqlStore advisory TX path is exclusive. Prepare smallest additive UNIQUE migration separately from standings/transfers; apply only with owner approval after duplicate check + isolated rehearsal.
- **Consequences:** No unapproved primary migration; defense-in-depth available when approved.

## ADR-028 — OpenFootball PL 2024–25 as representative historical fixtures

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Phase 6.1 representative historical fixture dataset is OpenFootball England Premier League 2024–25, subject to identity and licensing checks at import time. Historical participants are resolved independently of current season clubs.
- **Consequences:** Planner defaults to this dataset; live AF fixture fill is not required for the representative set.

## ADR-027 — Disable standings/transfers until uniqueness exists

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Phase 6.1 does not import standings or transfers. `standing_rows` has `(standings_id, team_id)` uniqueness but parent `standings` lacks season/stage/scope uniqueness; transfers lack a natural UNIQUE. Writers return `unsupported`.
- **Consequences:** Avoid duplicate boards/transfers; additive migration proposed, not applied to primary.

## ADR-026 — Match soft-identity lock must share the write transaction

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Concurrent fixture upserts use `pg_advisory_xact_lock` and perform find/insert on the **same** postgres.js transaction. Drizzle/Neon HTTP `getDb()` is not used inside that critical section.
- **Consequences:** Prevents duplicate matches under concurrent workers; callers should pass `sql` into production writers for match-heavy jobs.

## ADR-025 — Atomic daily+minute quota reservation

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** `createSqlStore.tryReserveDailyAndMinute` reserves both windows in one transaction with advisory locks; minute failure rolls back daily. Unique index on rate windows proposed for TEST/primary approval (`0002` proposal). No silent memory quota in production.
- **Consequences:** Shared allowance cannot be exceeded by racing workers; uncertain HTTP outcomes still do not refund reserved units.

## ADR-024 — Match registry UUID alignment

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** When matches participate in the canonical registry, `matches.matches.id` may equal the corresponding `entity_registry.id` UUID. Provider maps always target registry IDs.
- **Consequences:** Simpler FK graph for events/lineups; ingestion must not mint duplicate match identities.

## ADR-023 — Dual checkpoint stores

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Provider coverage cursors live in `ingestion.sync_checkpoints`. Job lease/resume metadata lives in `system.sync_jobs.checkpoint_json`. Advance provider checkpoints only after successful persistence.
- **Consequences:** Workers can resume orchestration without overwriting provider coverage; integration tests validate both paths separately.

## ADR-022 — SqlStore required for durable quota/jobs

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Production ingestion and isolated integration use `createSqlStore` against `system.*`. Memory store is unit-test only; production ingestion engine rejects memory fallback.
- **Consequences:** No silent quota drift in production; Phase 5 integration proves concurrent reservation + skip-locked claims on TEST branch.

## ADR-021 — No primary migration for Phase 5 MVP

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Phase 5 delivers application-layer ingestion on existing Phase 3 schema. No new Drizzle migration to primary for ingestion MVP.
- **Consequences:** Bulk import and worker wiring deferred to Phase 6; schema changes require explicit approval.

## ADR-020 — Phase 4.1 limited live smoke with unverified spare keys

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Authorize bounded live smoke (≤18 requests; retries off) through the central engine. Mark only the exercised credential env vars as smoke-tested; leave additional keys **unverified**. Treat API-Football free-plan season filters that return `errors.plan` as restricted, not as engine failure. Fix static-provider JSON parsing for GitHub `text/plain` responses.
- **Consequences:** Live contracts partially verified. No primary schema change. Phase 5 may start when requested.

## ADR-019 — Phase 4 API engine on existing system tables

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Implement the multi-provider request engine against existing `system.api_*`, `sync_jobs`, and `distributed_locks` without a primary schema migration. Use process-local cache/dedupe (documented as non-distributed). Place executable adapters under `src/lib/providers/` (not a parallel `data-providers/` tree). Default authenticated providers to a conservative **shared** quota group.
- **Consequences:** No Phase 4 Neon migration. Live provider calls remain blocked until owner approval. Optional additive columns for cooldown/reservation ledger deferred.

## ADR-018 — Primary Phase 3 migrate via standard drizzle-kit only

- **Date:** 2026-12-01
- **Status:** Accepted (executed)
- **Decision:** Apply Phase 3 to primary with `npm run db:migrate` (`drizzle.config.ts` → `DATABASE_DIRECT_URL`). Preflight fail-closed on host identity and Phase 2 baseline. Recovery relies on Neon Instant Restore (Free history window) without paid upgrades; do not auto-reset primary on failure.
- **Consequences:** Primary now has Phase 2 + Phase 3. Temporary rehearsal branch retained until owner deletes it. Phase 4 may start when requested.

## ADR-017 — Clean standard drizzle-kit migrate is the production path

- **Date:** 2026-12-01
- **Status:** Accepted (Phase 3.3 proven; Phase 3.4 executed)
- **Decision:** Primary apply must follow the Phase 3.3 path only: clean Phase 2 baseline → `npm run db:phase32-migrate` / primary `db:migrate` via drizzle-kit. Do not use `db:phase32-apply` SQL fallback or manual history inserts for production.
- **Consequences:** Phase 3.2 recovery validated schema correctness; Phase 3.3 validated the real apply command; Phase 3.4 applied it to primary.

## ADR-016 — Isolated Neon branch for Phase 3 migration rehearsal

- **Date:** 2026-12-01
- **Status:** Accepted (rehearsal executed; clean path re-proven in 3.3)
- **Decision:** Rehearse Phase 3 on Neon branch `phase3-migration-test` using `TEST_DATABASE_URL` / `TEST_DATABASE_DIRECT_URL` and `drizzle.config.rehearsal.ts`. Fail closed when TEST endpoints are missing or equal production, or when the branch is not a clean Phase 2 baseline. Never overwrite primary `DATABASE_*` or apply Phase 3 to primary without owner approval.
- **Consequences:** Production stayed Phase-2-only during rehearsal. Pending `0001` omits Phase 2 UNIQUE index recreations so standard migrate succeeds.

## ADR-015 — Dynamic credential env discovery

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Discover `*_KEY_N` credentials dynamically (nonconsecutive, empty ignored, SHA-256 duplicate fingerprints). Register future provider prefixes without schema changes. DB holds env-var refs + health/`is_enabled` + quota groups only. Full request engine remains Phase 4.
- **Consequences:** Operators can add keys via env alone; three template keys are initial config, not a limit.

## ADR-014 — Storage budget gates without auto-deletion

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Use configurable `NEON_STORAGE_BUDGET_BYTES` with 60/75/85/90% planning thresholds for future ingestion controls. Never auto-delete; never add Neon projects for free-tier pressure.
- **Consequences:** Operators can restrict bulk/nonessential ingest before hitting hard limits.

## ADR-013 — Bigint identity as JS bigint

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** High-volume identity columns use Drizzle `bigint({ mode: "bigint" })` plus `serializeForJson` / string helpers — never `Number()`.
- **Consequences:** Safe beyond `Number.MAX_SAFE_INTEGER`; APIs must stringify before JSON.

## ADR-012 — Drizzle snapshot baseline for incremental generates

- **Date:** 2026-12-01
- **Status:** Accepted
- **Context:** Missing `0000_snapshot.json` caused Phase 3 generate to recreate Phase 2 tables.
- **Decision:** Treat `drizzle/meta/0001_snapshot.json` as the authoritative generate baseline. Keep applied `0000` SQL immutable. Do not hide CREATE TABLE drift with `IF NOT EXISTS`. Verify no-change generates via `npm run db:check-generate`.
- **Consequences:** Future `db:generate` is incremental; sanitize script is historical bootstrap only.

## ADR-011 — Additive Phase 3 migration only

- **Status:** Accepted (refined in Phase 3.1)
- **Decision:** Keep `0000_phase2_schemas.sql` immutable; ship additive `0001_phase3_football_schema.sql`. Phase 2 extensions use `ADD COLUMN IF NOT EXISTS`; new tables/indexes are exact creates. Never `drizzle-kit push` to primary.
- **Consequences:** Safe review/apply path on existing `neondb` without masking schema drift on new objects.

## ADR-010 — Shared teams model + extended entity registry

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Single `core.teams` with `team_kind` club/national; extend `entity_registry` instead of a second identity system; high-volume children use `bigint identity`.
- **Consequences:** Unified match FKs; provider maps attach to canonical registry IDs.

## ADR-009 — Health endpoint deep-probe auth

- **Status:** Accepted
- **Decision:** `/api/health/infrastructure` returns cheap booleans by default; live Neon/R2 probes require `SYNC_WORKER_SECRET` bearer auth.
- **Consequences:** Prevents unauthorized expensive cloud operations via a public URL.

## ADR-008 — Next.js 16 proxy convention

- **Date:** 2026-12-01
- **Status:** Accepted
- **Decision:** Replace deprecated `middleware.ts` with `src/proxy.ts` exporting `proxy`, using Supabase `getClaims()` for session refresh and protected-route gating.
- **Consequences:** Aligns with Next.js 16 + current Supabase SSR guidance; Edge runtime config is not used.

## ADR-007 — Supabase Auth + Neon app data split

- **Status:** Accepted
- **Decision:** Supabase owns auth cookies/sessions; Neon `app` schema stores user-linked application rows keyed by `supabase_user_id`. Server must validate session before access.
- **Consequences:** No reliance on Supabase RLS for Neon tables.

## ADR-006 — Single Neon DB with PostgreSQL schemas (Phase 2)

- **Date:** 2026-12-01
- **Status:** Accepted
- **Context:** Phase 2 forbids creating additional Neon projects; Phase 1 allowed logical multi-DB roles.
- **Decision:** Use one Neon database with schemas `core`, `matches`, `statistics`, `history`, `ingestion`, `system`, `app`. Keep `DATABASE_URL` (pooled) + `DATABASE_DIRECT_URL` (migrations). Retain optional role URLs for a future split.
- **Consequences:** Simpler FKs and migrations now; routing code still names logical roles.

## ADR-005 — Design token set

- **Status:** Accepted
- **Decision:** Brand dark navy + electric lime tokens in CSS variables + TS mirror; Geist + Oswald.
- **Consequences:** Phase 7 UI builds on these tokens; light mode overrides provided.

## ADR-004 — Credential quota groups

- **Status:** Accepted
- **Decision:** Multiple API keys may share one account allowance via quota groups; never assume 1 key = 1 independent quota.
- **Consequences:** Exhausted groups defer work; live traffic prioritized.

## ADR-003 — Logical multi-database routing

- **Status:** Accepted
- **Decision:** Define core/matches/statistics/history/system roles with deterministic routing; physically co-locate when practical until scale requires split.
- **Consequences:** No random sharding; owner approval required before new DB projects.

## ADR-002 — Modular monolith + workers

- **Status:** Accepted
- **Decision:** Single Next.js deployable for web/API; independently executable sync workers for high-frequency jobs.
- **Consequences:** Avoid microservices early; cron alone is insufficient for 15s live targets.

## ADR-001 — Greenfield Next.js scaffold

- **Date:** 2026-12-01
- **Status:** Accepted
- **Context:** `Football Hub` workspace was empty (no package.json, no git).
- **Decision:** Initialize Next.js App Router + TS + Tailwind in-repo (`football-hub` package name) rather than waiting for an external template.
- **Consequences:** Phase 1 owns baseline tooling; later phases add Drizzle, shadcn, workers, etc.
