# Progress tracker

Last updated: 2026-12-03

## Current phase

**Phase 6.4C — Brazilian and Saudi historical matches** — **Complete** (new dump pending isolated restore)

## Phase 6.4C summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64C_API_OK` / `OWNER_PHASE64C_IMPORT_OK` / backup YES. Kickoff repair, European result reconciliation, round backfill, coach correction, and stadium AF 1374 remain unauthorized. |
| Baseline | Matched 14,507 matches / 13,781 verified FT / 355 clubs / 51,011,584 bytes. No unexplained diff. |
| Restore | `phase64b-secondary-history.dump` SHA `38144d7a…` restored into empty `football_hub_phase64c_restore` (78 tables, 114 FKs, 14,507 matches). **backupRecoverable=true**. Partial `football_hub_phase64b_secondary_restore` was left in place and not dropped. |
| Import | 2,372 matches (Brazil 2022 via AF league 71; Brazil 2023–2025 via FD BSA; Saudi 2022/23–2024/25 via AF 307). +32 clubs/profiles, +3 core seasons, +7 competition seasons, +132 participation. |
| Counts | Matches 16,879; verified FT 16,153; fixtures without FT still 726; clubs 387; players 951; coaches 68. |
| Storage | 51,011,584 → 56,246,272 bytes (+4.99 MiB, under the 20 MiB ceiling). |
| HTTP | 0 discovery + 11 retrieval + 5 failed; remaining 29 of 40. Quota-blocked 0. |
| Backup | `postgres/2026-12-03/phase64c-brazil-saudi-history.dump` SHA `0d66f0ba85318aa21b0c3dfb391fa078551a90cf01bd6479ba8f89f37812622a`. **backupRecoverable=false** until its own isolated restore. |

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
| Backup | `postgres/2026-12-02/phase64b-secondary-history.dump` SHA `38144d7a082be6c67361282b219b45c23a52f217e042ccbd97e6058871c5b845`; restore-verified in Phase 6.4C |

## Next

- Phase **6.4D** is planned only (`docs/ops/phase64d-source-plan.json`). No production import.
- Isolated restore of `phase64c-brazil-saudi-history.dump` before treating it as recoverable.
- Still unauthorized: legacy kickoff-precision repair, European FT reconciliation (726 fixtures), European round backfill, coach appointment correction, stadium AF 1374.
- TEST/restore branches expire ~13–14 days from the 2026-12-02 screenshots. Production does not expire.
