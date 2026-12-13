# Deployment

## Targets

- **App:** Vercel
- **DB:** Neon PostgreSQL
- **Auth:** Supabase
- **Storage:** Cloudflare R2
- **CI:** GitHub Actions
- **Workers:** separately hosted/executable process (not only cron)

## Environment

Configure all variables from `.env.example` in the host. Preview and production must use distinct credentials where possible.

## CI expectations (future)

- Lint, typecheck, unit tests on PR
- Playwright smoke on main (later)
- No secret values in logs

## Neon branch lifecycle (Free plan)

| Branch | Role | Expiration (from 2026-12-02 Console) |
| --- | --- | --- |
| `production` | Primary `ep-blue-frog-bi1rmaxd` | Never |
| `phase3-migration-test` | TEST `ep-holy-rice-bimtgatl` | 13 days on the owner screenshot supplied for 6.4D.1-F |
| `phase53-restore-verify` | Restore DBs including `football_hub_phase64d1_uefa_restore` | 13 days on the owner screenshot supplied for 6.4D.1-F |

Recommendation: before child branches expire, keep R2 dumps; do not delete restore databases. `phase64d1-uefa-history.dump` is restore-verified on `football_hub_phase64d1_uefa_restore`. `phase64d1f-uefa-finalized.dump` is uploaded and `backupRecoverable=false` until its own isolated restore. Partial `football_hub_phase64b_secondary_restore` must not be dropped or overwritten. No branch expiration was changed.

## Phase 1 note

Deployment pipelines are documented, not fully automated yet.

## Phase 16 activation

Do these in order, and do not start them from Phase 15D:

1. The owner chooses a Supabase user, then runs `npx tsx scripts/admin-bootstrap.ts --target=test --user=<supabase-user-uuid>` and, after reading the dry-run, `npx tsx scripts/admin-bootstrap.ts --target=test --user=<supabase-user-uuid> --approve`. Production stays unchanged unless the owner also passes `--target=primary --approve --confirm=GRANT-PRODUCTION-ADMIN`.
2. The pre-migration dump SHA-256 `39342d96fc78eb7ae1c5eda68542260306dc53eebe76e652e5987bd14d80bab6` has a clean restore in local `football_hub_restore_20261212`. The post-migration dump is `postgres/2026-12-12/phase16a3-post-migration.dump`, SHA-256 `01b0d2a03579538f3c9282df5deeb6c52e0e9802ad482d8aa90a52da1abe255f`. Its download checksum matches. Local PostgreSQL 18.4 restored it without errors into `football_hub_postmigration_20261212`. 741 `pg_attver` lines were removed. The transformed SQL SHA-256 is `a3c5d30c66356f4693f3cd37e1d3dc1bc3a1003b48a9dba89b3bb828b4bf26c2`. The restore has 81 application tables, 117 foreign keys, zero invalid foreign keys, and the production counts. Do not create a Neon restore database. The earlier local databases stay in place.
3. Production migration is applied. `npm run db:migrate` applied `0002_phase14d_app_columns` and `0003_phase16a2_operations` on `ep-blue-frog-bi1rmaxd` / `neondb`. SQL size is 59,408,384 bytes. Recovery of the pre-migration schema remains the private R2 dump and `football_hub_restore_20261212`, not a down migration.
4. Re-read provider permissions and quota headers before a collection run. Unknown quota blocks activation.
5. Run current-season synchronization only through the existing approved command.
6. Enable missing collectors, media identity discovery, quality corrections, and persistent schedules only after their schema and workers exist.
7. Run the worker from the CLI or a cloud host. Scheduled collection must not depend on Cursor, an AI API, or the owner's computer. GitHub Actions free minutes are a scheduled job, not a continuous process. Do not assume a free host keeps a worker running. The latest recovery point is `postgres/2026-12-12/phase16a6-post-repair.dump`, SHA-256 `6a767b85bb75b8a3cf12bc34f529e861b0801e840fd386be242b9823387987d9`, restored into local `football_hub_postrepair_20261212`. It has 18,072 matches and 8 official tables. Production schedules stay disabled until tests, this recovery point, the worker, quota, permissions, storage, the Vercel deploy, and one cloud run all succeed. `.github/workflows/collection.yml` is manual only. It runs one production cycle when `OWNER_COLLECTION_WORKER_APPROVAL` is `OWNER_COLLECTION_WORKER_OK`. The app host needs `DATABASE_URL`, `DATABASE_DIRECT_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, the R2 variables, and the existing provider key variables. Do not rename them. Do not put values in the repository.
