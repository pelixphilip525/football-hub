# Progress tracker

Last updated: 2026-12-02

## Current phase

**Phase 6.3C.3B — featured club squad expansion Batch B** — **Complete**

## Phase 6.3C.3B summary

| Item | Result |
| --- | --- |
| C.3A backup restore | `phase63c3a-post-import.dump` SHA `122f9bf84c41e846540f5bdcb043ab103e599b0937f13c5f1e304324dc5e4b15` → `football_hub_phase63c3b_restore` — **backupRecoverable=true**. `football_hub_phase63c3a_restore` not overwritten |
| Saudi audit | Al Hilal = existing `al-hilal-saudi-fc` (`Al-Hilal Saudi FC`); Al Ahli = existing `al-ahli-jeddah` (`Al-Ahli Jeddah`). Both in SPL 2024 (18/18). **0 new club identities** |
| Batch B clubs | All 10 resolved to existing canonical UUIDs; squads imported |
| Players | 646 → **951** (+305 identities; original 646 preserved) |
| Coaches | 50 → **68** (+18) |
| Memberships / appointments | observation memberships 951; appointments 36→41; 9 appointments deferred (non-ISO dates / extra open careers) |
| API | 8 live requests this resume (FD 2 + AF 6); first run used 5 FD; retained Phase 6.2 Saudi team list (no extra AF discovery request). Failed requests: 0 |
| Storage | 17,170,432 → 17,711,104 bytes (~+0.52 MiB) / 8 MiB |
| Conflicts | AF 307 resolved; stadium 1374 still open |
| Timeout resilience | First run checkpointed 4 clubs then failed on FD `2026-03` appointment date; resume skipped completed checkpoints; Flamengo bulk replay inserted 0 |
| Backup | `postgres/2026-12-02/phase63c3b-post-import.dump` SHA `8e5bdab8c8f363170ca15dae70da3ae6c604d2387afe4c9b3b2d381dc1aa2025` — isolated restore **pending** (`football_hub_phase63c3b_restore_b` or newer empty DB) |
| Featured squads | **30 cumulative** |

Evidence: `docs/ops/phase63c3b-import-evidence.json`, `docs/ops/phase63c3b-phase63c3a-restore-evidence.json`, `docs/ops/phase63c3b-backup-evidence.json`, `docs/ops/phase63c3b-club-metrics.jsonl`

## Next

- Isolated restore of `phase63c3b-post-import.dump` (do not overwrite `football_hub_phase63c3a_restore` or `football_hub_phase63c3b_restore`).
- Phase 6.3C.4 biography enrichment under **new** tokens `OWNER_PHASE63C4_*` (plan only; do not execute in 6.3C.3B).
