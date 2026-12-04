# Testing

## Tools

- **Vitest** — unit + conditional integration (`tests/`)
- **ESLint** + **TypeScript strict**
- **`npm run infra:check`** — live Neon/R2 probes
- **`npm run auth:check`** — live Supabase auth + Neon profile checks
- **`npm run db:verify`** — distinguishes Phase 2 applied vs Phase 3 pending
- **`npm run db:check-generate`** — isolated no-change migration generate proof
- **`npm run db:phase63a-restore-verify`** — restore `phase62-post-repair-final.dump` into `football_hub_phase62_restore`
- **`npm run db:phase63a-integrity-audit`** — read-only production integrity audit
- **`npm run db:phase63a-db-benchmark`** — TEST-only player batch benchmark
- **`npm run db:phase63b-import`** — Phase 6.3B controlled player/coach import (requires phase-specific owner tokens + `--execute`)
- **`npm run db:phase63c1-restore-verify`** / **`db:phase63c1-integrity-audit`** / **`db:phase63c1-db-benchmark`**
- Phase 6.3A tests: `tests/phase63a-*.test.ts` (competition identity, player identity, TEST persistence)
- Phase 6.3B: TEST rehearsal before each production club slice; cached Arsenal idempotency replay; orphan/duplicate SQL audit in evidence `postVerify`
- Phase 6.3C.1 tests: `tests/phase63c1-*.test.ts` (quota minute/day, restore allowlist, bulk multi-row + rollback on TEST)
- Phase 6.3C.3B: `tests/phase63c3b-resume.test.ts` (checkpoint skip, CONNECT_TIMEOUT snapshot retry, unknown commit, backup-after-import independence); `npm run db:phase63c3b-restore-verify` / `db:phase63c3b-import`
- Phase 6.3C.4A: `tests/phase63c4a-enrich.test.ts` (position vocab, TEST enrich + DOB conflict + position repair); `npm run db:phase63c4a-restore-verify` / `db:phase63c4a-enrich`
- Phase 6.3C.4B: `tests/phase63c4b-enrich.test.ts` (birthplace replay, checkpoint fail-closed, SQL typing empty/single/multi/null, TEST rollback); `npm run db:phase63c4b-restore-verify` / `db:phase63c4b-enrich`
- Phase 6.3C.4C: `tests/phase63c4c-close.test.ts` (availability contract, match identity, restore allowlist); `npm run db:phase63c4c-restore-verify` / `db:phase63c4c-close` / `db:phase64-match-benchmark`
- Phase 6.4B: `tests/phase64b.test.ts` + `tests/phase64b-live.test.ts`; `npm run db:phase64b-restore-verify` / `db:phase64b-preflight` / `db:phase64b-retrieve` / `db:phase64b-import`.
- Phase 6.4C: `tests/phase64c.test.ts` (season mapping, Saudi identity, transliteration ambiguity, missing scores, checkpoint skip, restore isolation). `npm run db:phase64c-restore-verify` / `db:phase64c-preflight` / `db:phase64c-retrieve` / `db:phase64c-import`.
- Phase 6.4D.2C.2: `tests/phase64d2c2.test.ts` (token rejection, capacity projection, Gate F, transient-error classification, direct shootout, commentary penalty, extra time, retained 2021 file, Jamaica fixture association). Pure unit tests stay parallel. Live Neon and R2 files run in one fork with a 120 second timeout. `npm run db:phase64d2c2-retrieve` / `db:phase64d2c2-preflight` / `db:phase64d2c2-import`.
- Phase 6.5B.1: `tests/phase65b1.test.ts` (thumbnail metadata, official thumbnail host, streamed byte limit, permanent retry rejection, mapping replay, upload failure). `npm run db:phase65b1-preflight` / `db:phase65b1-rehearsal` / `db:phase65b1-recover` / `db:phase65b1-import` / `db:phase65b1-restore`.
- Phase 6.5B: `tests/phase65b.test.ts` (exact identifier, name-only rejection, same-name players, birth date, nationalities, ambiguous candidates, subject attribution, restricted license, object key, upload failure, missing photograph placeholder). `npm run db:phase65b-preflight` / `db:phase65b-discover` / `db:phase65b-rehearsal` / `db:phase65b-import`.
- Phase 6.5A.1: `tests/phase65a1.test.ts` (QID, website corroboration, shared stadium, gender, founding year, duplicate QID, Bundesliga separation, flags). `npm run db:phase65a1-preflight` / `db:phase65a1-discover` / `db:phase65a1-rehearsal` / `db:phase65a1-restore`.
- Phase 6.5A: `tests/phase65a.test.ts` (license, identity, unsafe URL, SVG, optimization, budgets, replay, placeholder). `npm run db:phase65a-preflight` / `db:phase65a-discover` / `db:phase65a-rehearsal` / `db:phase65a-import`.
- Phase 6.4E: `tests/phase64e.test.ts` (eligibility, regulation versus shootout, standings invariants, form, head-to-head symmetry, midnight display, read-only SQL rejection). `npm run db:phase64e-audit`.
- Phase 6.4D.3A: `tests/phase64d3a.test.ts`. A live file starts with a read-only TEST `select 1`. Writes and transactions are not retried. `npm run db:phase64d3a-preflight` / `db:phase64d3a-restore` / `db:phase64d3a-discover` / `db:phase64d3a-rehearsal`.
- Phase 6.4D.2C.1-R: `tests/phase64d2c1r.test.ts` (token rejection, exact cleanup allowlist, protected and wrong-endpoint rejection, minimum reclamation, direct shootout, Copa América 2021 retained file). `npm run db:phase64d2c1r-cleanup` / `db:phase64d2c1r-restore` / `db:phase64d2c1r-integrity`.
- Phase 6.4D.2C.1: `tests/phase64d2c1.test.ts` (decimal-GB capacity, stress multiplier, duplicate inventory, parser regressions, venue neutrality). `npm run db:phase64d2c1-preflight` / `db:phase64d2c1-restore` / `db:phase64d2c1-provenance` / `db:phase64d2c1-cleanup`.
- Phase 6.4D.2B: `tests/phase64d2b.test.ts` (token isolation, home nations, OpenFootball parsing, Euro 2020 dates, valid extra time, valid shootout, invalid combined score). `npm run db:phase64d2b-preflight` / `db:phase64d2b-retrieve` / `db:phase64d2b-import`.
- Phase 6.4D.2A: `tests/phase64d2a.test.ts` (token isolation, association separation, historical deferral, Euro 2020 edition label, group points, bracket non-inference). `npm run db:phase64d2a-preflight` / `db:phase64d2a-restore-verify` / `db:phase64d2a-discover` / `db:phase64d2a-rehearse`.
- Phase 6.4D.1-F: `tests/phase64d1f.test.ts` (token isolation, name-only and country rejection, Girona and Celtic acceptance, occupied mapping rejection, restore allowlist). `npm run db:phase64d1f-preflight` / `db:phase64d1f-restore-verify` / `db:phase64d1f-import`.
- Phase 6.4D.1: `tests/phase64d1.test.ts` (continental score semantics, stage labels, two-leg identity, restore isolation). `npm run db:phase64d1-restore-verify` / `db:phase64d1-preflight` / `db:phase64d1-retrieve` / `db:phase64d1-import`. Resume preflight: `npm run db:phase64d1-resume-preflight`.

## Phase 2 coverage

| Area | Command / file | Live? |
| --- | --- | --- |
| Env schema | `tests/env.test.ts` | no |
| Drizzle routing + Neon `select now()` | `tests/db.test.ts` | yes when `DATABASE_URL` set |
| R2 validation + upload/retrieve/private | `tests/r2.test.ts` | yes when R2 set |
| Supabase config / unauthenticated getUser | `tests/supabase.test.ts` | partial |
| Health endpoint hardening | `tests/health-endpoint.test.ts` | no (local handler) |
| Private bucket invariants | `tests/auth-security.test.ts` | no |
| Auth register/login/logout/recovery/profile | `npm run auth:check` | **yes** |
| Protected route redirect | browser `/profile` | **yes** (verified) |
| Session persistence after refresh | browser manual | owner follow-up |

## Phase 3 / 3.1 coverage

| Area | File / command | Notes |
| --- | --- | --- |
| Schema shapes | `tests/phase3-schema.test.ts` | Offline |
| Match SQL filters, cursors, bigint, storage gates, bounds | `tests/phase3-1-optimization.test.ts` | Offline |
| Migration journal/snapshot consistency | `tests/migration-generate.test.ts` | Offline |
| Dynamic credential discovery (0–100 slots, duplicates, future provider) | `tests/credential-discovery.test.ts` | Offline — **no real API calls** |
| Phase 4 API engine (quota, cache, breaker, mocks, SSRF redaction) | `tests/phase4-api-engine.test.ts` | Offline mocks |
| Phase 4 concurrent reservation + job claim | `npm run db:phase4-integration` | Isolated TEST branch only |
| Phase 4.1 live smoke (budgeted) | `scripts/phase41-live-smoke.ts` (+ residual) | Live — owner-authorized; retries off |
| Integrity contracts (registry, FKs, quotas, nullable stats) | `tests/db-integrity-contracts.test.ts` | Offline |
| No-change generate | `npm run db:check-generate` | Isolated `.tmp` workspace |
| Apply Phase 2+3 on disposable Postgres | — | **Not available** in this environment |
| Primary Neon Phase 3 migrate | `npm run db:migrate` + `db:verify` | **Applied** (Phase 3.4) |

## Phase 3.2 isolated branch rehearsal

| Step | Command | Target |
| --- | --- | --- |
| Gate unit tests | `tests/test-branch-gate.test.ts` | Offline |
| Preflight | `npm run db:phase32-preflight` | `TEST_DATABASE_*` only |
| Migrate | `npm run db:phase32-migrate` | `drizzle.config.rehearsal.ts` |
| Verify | `npm run db:phase32-verify` | Isolated branch |
| Synthetic integration | `npm run db:phase32-integration` | Isolated branch only; cleans up |

## Phase 5 coverage

| Area | Command / file | Notes |
| --- | --- | --- |
| Normalizers, merge, resolver, validation | `tests/phase5-ingestion.test.ts` | Offline; `synth:` fixture namespace |
| SqlStore + ingestion DB gates | `npm run db:phase5-integration` | TEST branch; fail-closed gate; cleans up |
| Throughput benchmark | `npm run db:phase5-benchmark` | In-memory; optional TEST checkpoint microbench |
| Phase 5.1 readiness unit tests | `tests/phase51-readiness.test.ts` | Quota atomicity, writers unsupported, preflight |
| Phase 5.2 prep unit tests | `tests/phase52-prep.test.ts` | PG tools probe, backup builders, waiver preflight, OF plan |
| Phase 5.1 isolated gates | `npm run db:phase51-integration` | Concurrent quota, writers, match lock, preflight |
| Phase 5.2 quota integrity | `npm run db:phase52-quota-integrity` | TEST; primary-like schema |
| Phase 5.1 DB benchmark | `npm run db:phase51-db-benchmark` | TEST only |
| Phase 5.2 DB benchmark | `npm run db:phase52-db-benchmark` | TEST; club-only rates |
| Backup dry-run / prepare | `db:phase51-backup-dryrun`, `db:phase52-backup-prepare`, `db:phase52-pg-tools` | Dump/upload/download verified |
| Phase 5.3 restore verify | `npm run db:phase53-restore-verify` | Empty disposable DB only; never primary/TEST |
| Phase 5.3 restore target unit tests | `tests/phase53-restore-target.test.ts` | Fail-closed host/database gates |
| Phase 5.3 preflight status | `npm run db:phase53-preflight-status` | `backupRecoverable` from evidence; owner token still required |
| Phase 6.1 controlled import | `npm run db:phase61-import` | Requires `OWNER_IMPORT_APPROVAL_TOKEN`; TEST then primary |
| Phase 6.1 score backfill | `npx tsx scripts/phase61-backfill-scores.ts` | Cached OF payload only |
| Phase 6.1.1 club profile TEST | `npm run db:phase611-club-profiles-test` | Isolated TEST only |
| Phase 6.1.1 club profile repair | `npm run db:phase611-repair-club-profiles -- --target=test\|primary` | Dry-run default; primary `--execute` needs owner token |
| Phase 6.2 restore verify | `npm run db:phase62-restore-verify` | New DB `football_hub_phase611_restore` |
| Phase 6.2 historical participation dry-run | `npm run db:phase62-historical-participation-dryrun` | Read-only primary analysis |
| Phase 6.2 DB benchmark | `npm run db:phase62-db-benchmark` | TEST Neon throughput |
| Test-branch isolation gate | `tests/test-branch-gate.test.ts` | Offline fail-closed host checks |
| Dual-target isolation | `tests/phase62-target-isolation.test.ts` | Same-process primary+TEST handles |
| Live workers / Phase 6.2 | — | **Not started** |
| Primary verify | `npm run db:verify` | Production `DATABASE_*` (read-only) |

Fail closed if TEST endpoints are missing or match production. Never print connection strings.

Phase 3.2 rehearsal (2026-12-01): integration **19/19** passed after controlled SQL recovery; primary remained Phase 2 only.

Phase 3.3 clean rehearsal (2026-12-01): fresh branch from primary → preflight (4 tables / history 1) → standard `db:phase32-migrate` only → verify (78 tables / history 2) → integration **19/19** → remigrate idempotent → `db:check-generate` no-change.

Phase 3.4 primary migrate (2026-12-01): target `ep-blue-frog` via `DATABASE_DIRECT_URL` → recovery point recorded (Neon Instant Restore) → `db:migrate` → verify 78 tables / history 2 / matching hashes → infra + auth regression → remigrate idempotent → quality gates. No synthetic football data on primary; no isolated integration against primary.

## Commands

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run db:check-generate
npm run db:phase32-preflight
npm run db:phase4-integration
npm run infra:check
npm run auth:check
npm run db:verify
```

## Distinguishing result types

- **Live automated:** executed against real Neon/Supabase/R2 with credentials
- **Offline automated:** pure unit/handler tests without cloud side effects
- **Manual owner:** browser refresh persistence / inbox delivery confirmation
- **Pending migrate:** `db:verify` must report Phase 3 as `pending`, not applied
