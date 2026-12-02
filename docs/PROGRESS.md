# Progress tracker

Last updated: 2026-12-02

## Current phase

**Phase 6.4A-R2 — owner capacity + historical import** — **Complete** (new dump not yet isolated-restore verified)

## Phase 6.4A-R2 summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64A_API_OK` / `OWNER_PHASE64A_IMPORT_OK` / backup YES |
| Neon Free Plan | Owner Console 2026-12-02: 1 GB storage, 100 CU-hours, 10 branches, 0.25–2 CU, Singapore, PG 18 |
| Branches | production (never expires); `phase3-migration-test` ~13d; `phase53-restore-verify` ~14d. 3/10 used. Do not create/delete branches. |
| TEST | `ep-holy-rice-bimtgatl` / `neondb` (expected branch `phase3-migration-test`). Primary `ep-blue-frog-bi1rmaxd`. |
| Gate F | Pass with owner limits + measured SQL inventory. Child-branch Console storage not displayed. Projected +40 MiB authorized; actual primary SQL growth 17.99 MiB → 38.88 MiB (~20.9 MiB). |
| Gate E | 25 OF datasets retrieved (commit `e6744429`), CC0-1.0, SHA-256 recorded |
| Import | 8528 inserted, 380 unchanged (PL 2024/25), 0 deferred/rejected/updated |
| Clubs | 237 → 282 (+45) with matching profiles |
| Matches | 380 → 8908; FT scores 380 → 8774 |
| Players/coaches | Unchanged 951 / 68 |
| HTTP | 7 discovery + 26 retrieval = 33; remaining 7 |
| Backup | `postgres/2026-12-02/phase64a-historical.dump` SHA `e5e98d70a0827cc3a32bb91acd6d9e92266cb035e301a432df1619cddfc74641` uploaded; **backupRecoverable=false** until isolated restore. Prior 4C dump remains recoverable. |
| Kickoff | Existing 380 still exact+midnight (repair not applied). New rows use `date`. |

## Next

- Phase **6.4B** (not executed): isolated restore of the new dump when branch/storage capacity allows; optional approved repair of 380 PL precision labels; player/event/lineup collection remains out of scope.
- Before TEST/restore branches expire (~13–14 days from 2026-12-02 screenshots): copy evidence off Neon; do not delete restore databases; R2 is the durable recovery path.
