# Progress tracker

Last updated: 2026-12-02

## Current phase

**Phase 6.3C.4C — final player audit, enrichment closure, historical match prep** — **Complete**

## Phase 6.3C.4C summary

| Item | Result |
| --- | --- |
| 4B backup restore | `phase63c4b-post-enrich.dump` SHA `003015a2ba7de83c8d21bc3fbe70f9aae2ee6f721bc0db34719a31a8b55d8f3e` → `football_hub_phase63c4b_restore` — **backupRecoverable=true** |
| Scope | Final 10 featured clubs; **no new identities** (951/68 preserved) |
| Live AF | **1 HTTP** `/players` Tottenham 2024 (5 exact-ID bios). Newcastle/Sevilla blocked by AF **daily quota** (engine, no extra HTTP). No 2025 probe. |
| Retained FD | 7 clubs: **206** exact-ID DOB/nationality updates from cached squads |
| Enriched | **211** players: DOB 141→**352**; nationality 121→**300**; birthplace/height/weight 141→**146** |
| Preferred foot | still **0** |
| Positions | **7** still missing (FD `position=null`); accepted optional-data limitation |
| Coaches | 68 / 41 unchanged; correction **not** executed |
| Storage | 17,809,408 → **17,956,864** bytes (+144 KiB) / 2 MiB |
| Backup | `postgres/2026-12-02/phase63c4c-post-enrich.dump` SHA `e40b063a0b1c7dc7b2dacf1dcfa8f2097d9932401545e565816450dccffd2bf7` — isolated restore pending into `football_hub_phase63c4c_restore` |
| Player milestone | **Initial 30-club collection closed** (optional bios incomplete by design) |
| 6.4 prep | `bulkPersistMatches` implemented; TEST bulk benchmark blocked by Neon 57P01/28P01 (retry when TEST is up) |

Evidence: `docs/ops/phase63c4c-final-player-evidence.json`, `docs/ops/phase63c4c-player-completeness.json`, `docs/ops/phase63c4c-phase63c4b-restore-evidence.json`, `docs/ops/phase63c4c-restore-inventory.json`, `docs/ops/phase64-historical-source-plan.json`

## Next

- Isolated restore of `phase63c4c-post-enrich.dump` into empty `football_hub_phase63c4c_restore`.
- Phase **6.4A** historical matches under **new** `OWNER_PHASE64A_*` tokens (not executed).
- Re-run `npm run db:phase64-match-benchmark` when TEST compute authenticates.
- Frontend (Phase 7) may proceed with missing-field contract; do not wait for 100% biographies.
