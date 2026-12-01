# Progress tracker

Last updated: 2026-12-01

## Current phase

**Phase 5.2 — backup, quota integrity, and initial import preparation** — **Complete (preparation only)**

Phase 6.1 remains **not authorized** until owner actions below are completed.

## Phase 5.2 results

| Gate | Result |
| --- | --- |
| `pg_dump` / `pg_restore` / `psql` | **Unavailable** on operator PATH — backup execute/upload/restore blocked |
| Quota integrity (SqlStore + advisory locks) | Primary schema **sufficient** without UNIQUE; UNIQUE recommended defense-in-depth |
| Proposed `0002` rate-limit UNIQUE | Prepared (`drizzle/proposals/0002_rate_limit_windows_unique.md`) — **not applied to primary** |
| Backup implementation | `backup-ops` + private R2 upload helpers; command preview via `db:phase52-backup-prepare` |
| R2 `football-hub-backups` | Remains **private**; upload gated by `OWNER_BACKUP_UPLOAD_APPROVAL` |
| Restore verification | Plan documented; **not executed** (needs disposable target + pg tools) |
| Writer session caches | Country ISO2 + registry canonical-key cache; batched slug/ISO2/external-id lookups |
| Phase 5.2 DB bench (n=40) | ~0.697 clubs/s insert; ~2.25/s unchanged (vs ~0.415 clubs/s Phase 5.1 clubs-only) |
| Quota integrity (TEST) | Pass (minute cap under concurrency; UNIQUE present on TEST, not relied upon) |
| Unit tests | **117/117** |
| Lint / typecheck / build | Pass |
| `db:verify` / `db:check-generate` | Pass / no schema drift |
| Live football API / real import | **0** / not started |

### Required owner actions before Phase 6.1

1. Install PostgreSQL **18** client tools (`pg_dump`, `pg_restore`, `psql`) on PATH.
2. Approve primary dump: `OWNER_BACKUP_DUMP_APPROVAL=YES` + `npm run db:phase52-backup-prepare -- --execute-local --primary`.
3. Approve R2 upload: `OWNER_BACKUP_UPLOAD_APPROVAL=YES` + `--upload`.
4. Approve disposable restore target (free Neon branch preferred) and verify restore.
5. Optionally approve additive `0002` rate-limit UNIQUE (not mandatory if SqlStore-only).
6. Issue explicit import approval token after preflight passes with `backupRecoverable` or explicit waiver token.

## Phase 5.1 results (retained)

| Gate | Result |
| --- | --- |
| Unit tests | **110/110** at 5.1 close (suite grown in 5.2) |
| Phase 5.1 isolated | **15/15** |
| DB benchmark (TEST) clarification | **100 clubs** in ~241 s → **~0.415 clubs/s**; **100 clubs + 50 matches** wall ~241 s → **~0.62 combined rows/s** (mixed metric was previously ambiguous) |
| Backup dry-run | Manifest prepared; **not recoverable** |
| Primary football writes | None |
| Live football API requests | **0** |

## Next

Do **not** start Phase 6 until backup/restore (or explicit waiver) and owner import approval are complete.
