# Progress tracker

Last updated: 2026-12-02

## Current phase

**Phase 6.4A-R — TEST recovery resume** — **Blocked** (Gates E and F)

## Phase 6.4A-R summary

| Item | Result |
| --- | --- |
| TEST | Pooled and direct **OK** on owner-updated endpoint `ep-holy-rice-bimtgatl` / `neondb`. Isolated from primary `ep-blue-frog-bi1rmaxd`. Prior `ep-dark-tooth-bi64z5tf` 28P01 not fully explained. |
| Tests | **192 passed, 0 failed** (previous 7 TEST failures recovered) |
| Gate B | Reused `phase63c4c-post-enrich.dump` SHA `e40b063a0b1c7dc7b2dacf1dcfa8f2097d9932401545e565816450dccffd2bf7` → `football_hub_phase64a_restore_b` |
| Benchmark | 100/500/1000 TEST inserts at ~20 / ~22 / ~46 matches/s; 9 / 30 / 37 SQL round trips; replay 20 unchanged |
| PL replay | 380/380 unchanged on TEST; 0 provenance growth; no live HTTP |
| Production | Unchanged (380 matches, 951 players, 237 clubs) |
| Gates | A,B,C,D,G pass. **E fail** (no payload SHA-256). **F fail** (Neon plan storage/compute limits unknown). |
| Import | **No production historical writes** |

## Next

- Owner: Neon Console storage used/limit, compute used/limit, branch count (Gate F).
- Then retrieve OpenFootball JSON under remaining **33** request budget, record SHA-256, TEST-rehearse one season, then production batch.
- Do not delete restore databases. Retention proposal: `docs/ops/restore-database-retention-plan.json`.
