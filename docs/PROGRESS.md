# Progress tracker

Last updated: 2026-12-01

## Current phase

**Phase 6.1.1 — club profile integrity correction** — **In progress (awaiting owner approval for primary repair)**

## Phase 6.1.1 status

| Gate | Result |
| --- | --- |
| Root cause | Confirmed: `persistTeamKind` wrote `core.teams` only; no `club_profiles` persistence |
| Writer fix | Club ingestion now persists `teams` + `club_profiles` (transactional when `sql` provided) |
| Hash-skip repair | Engine still invokes club/team writers on content-hash unchanged so missing profiles are repaired |
| Metadata recovery | FD cache websites 116/120; stadium links via `venue:{code}:{teamId}` 116/120; city 0 (no reliable field) |
| Isolated TEST | Pass (`npm run db:phase611-club-profiles-test`) |
| Primary dry-run | Prepared — **no writes**; 120 missing profiles |
| Primary repair | **Blocked** pending explicit owner approval |
| Migration 0002 | Not applied |
| Phase 6.2 | Not started |

Evidence:

- `docs/ops/phase61-import-evidence.json` (corrected: identities 120 / profiles 0)
- `docs/ops/phase611-club-profiles-primary-dryrun.json`
- `docs/ops/phase611-integrity-audit.json`

### Production dry-run summary (read-only)

| Metric | Value |
| --- | --- |
| Existing club teams | 120 |
| Existing club profiles | 0 |
| Missing profiles | 120 |
| Recoverable website | 116 |
| Recoverable stadium relationship | 116 |
| Recoverable city | 0 (left null) |
| Expected new profiles | 120 |
| Expected storage growth | ~24 KiB |
| Exact dry-run command | `npx tsx scripts/phase611-repair-club-profiles.ts --target=primary` |
| Exact execute command | `OWNER_IMPORT_APPROVAL_TOKEN=OWNER_IMPORT_OK npx tsx scripts/phase611-repair-club-profiles.ts --target=primary --execute` |
| Required | Owner approval + fresh post-import backup |

### Remaining integrity checks (primary read-only)

| Check | Result |
| --- | --- |
| Competition participation | 120/120 clubs covered; 0 clubs without participation |
| Historical fixtures | 380 PL 2024–25 matches; 380 scored; 0 missing team FKs |
| DB routing isolation | TEST ≠ primary hosts; teams→core, matches→matches |
| Performance | ~14.1 MiB DB; repair bounded/transactional |

## Phase 6.1 results (complete; profiles incomplete)

| Gate | Result |
| --- | --- |
| Owner token | `OWNER_IMPORT_OK` accepted |
| Backup evidence | Validated (`phase53-primary.dump`, SHA match, `backupRecoverable=true`) |
| External requests | **10 / 25** |
| Production ingestion records | **768 / 1280** |
| Club **team identities** | **120** |
| Club **profiles** | **0** (gap — Phase 6.1.1) |
| Stadiums / participation | 113 / 120 |
| PL 2024–25 fixtures | **380** inserted, scores 380/380 |

## Next

1. Owner approval for primary club_profiles repair execute.
2. Fresh post-repair backup.
3. Phase 6.2 only when requested.
