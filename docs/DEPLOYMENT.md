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
