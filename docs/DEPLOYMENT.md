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
| `phase3-migration-test` | TEST `ep-holy-rice-bimtgatl` | ~13 days |
| `phase53-restore-verify` | Restore DBs including `football_hub_phase64a_restore_b` | ~14 days |

Recommendation: before child branches expire, keep R2 dumps; do not delete restore databases; do not create a new restore DB until storage headroom is re-checked. Isolated restore of `phase64a-historical.dump` is a future approved step.

## Phase 1 note

Deployment pipelines are documented, not fully automated yet.
