# Progress tracker

Last updated: 2026-12-02

## Current phase

**Phase 6.4B — secondary European historical matches** — **Complete** (new dump pending isolated restore)

## Phase 6.4B summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64B_API_OK` / `OWNER_PHASE64B_IMPORT_OK` / backup YES. Kickoff repair **deferred** (no dedicated token). |
| Restore | `phase64a-historical.dump` SHA `e5e98d70…` → `football_hub_phase64a_historical_restore`, 114 FKs, 8908 matches, **backupRecoverable=true** |
| Missing FT audit | **134** scheduled 2025–26 Big-5 fixtures; source payloads also lack FT (`source_coverage_no_ft`). No 0–0 conversion. |
| Kickoff | 380 PL 2024/25 exact-midnight candidates audited; not repaired |
| Datasets | 21 available / 9 gaps (BE, SCO, TR before 2024–25). HTTP 1 discovery + 21 retrieval; remaining **18** |
| Import | **5599** inserted, 0 unchanged/deferred/rejected. +73 clubs/profiles, +333 participation, competition_seasons 39→60 |
| Matches | 8908 → **14507**; FT 8774 → **13781** |
| Players/coaches | Unchanged 951 / 68 |
| Storage | 38,879,232 → 51,011,584 bytes (**+12.1 MiB** / 30 MiB cap) |
| Throughput | ~26.7 inserted matches/s; 609 SQL round trips; wall ~459 s |
| Backup | `postgres/2026-12-02/phase64b-secondary-history.dump` SHA `38144d7a082be6c67361282b219b45c23a52f217e042ccbd97e6058871c5b845` uploaded; **backupRecoverable=false** until isolated restore |

## Next

- Phase **6.4C** (not executed): Brasileirão Série A and Saudi Pro League source discovery plan in `docs/ops/phase64c-source-plan.json`.
- Isolated restore of the 6.4B dump; optional kickoff-precision repair token; TEST/restore branches expire ~13–14 days from 2026-12-02.
