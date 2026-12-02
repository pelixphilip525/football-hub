# Progress tracker

Last updated: 2026-12-02

## Current phase

**Phase 6.3C.4B — second player biography enrichment + position audit** — **Complete**

## Phase 6.3C.4B summary

| Item | Result |
| --- | --- |
| 4A backup restore | `phase63c4a-post-enrich.dump` SHA `51c0570a7aeb851ac06ad77aedb64e8f5e6a2352b09dec32242ed9afd1ffe038` → `football_hub_phase63c4a_restore` — **backupRecoverable=true** |
| Scope | 10 clubs, **317** memberships; **no new identities** (951/68 preserved) |
| AF `/players` | **4** live requests (Atlético/Napoli/Roma 2024 page 1 + Atlético 2025 probe, plan-restricted); Group B reused C.2 2024 cache |
| Exact-ID matches | 69 of 200 examined bios; 131 historical unmatched (not created); 52 previously enriched unchanged |
| Enriched | **17** players: DOB/birthplace/height/weight 124→**141**; distinct nationality 109→**121** |
| Preferred foot | still **0** |
| Positions | 7 missing remain — retained FD squads have `position=null`; no fabricated repairs |
| Coaches | 68 / 41 unchanged; correction token **not** activated |
| Storage | 17,809,408 bytes (reported growth 0; provenance 2294→2311) |
| Backup | `postgres/2026-12-02/phase63c4b-post-enrich.dump` SHA `003015a2ba7de83c8d21bc3fbe70f9aae2ee6f721bc0db34719a31a8b55d8f3e` — isolated restore pending into `football_hub_phase63c4b_restore` |

Evidence: `docs/ops/phase63c4b-import-evidence.json`, `docs/ops/phase63c4b-player-completeness.json`, `docs/ops/phase63c4b-position-repair-evidence.json`, `docs/ops/phase63c4b-checkpoint-audit.json`, `docs/ops/phase63c4b-phase63c4a-restore-evidence.json`, `docs/ops/phase63c4b-club-metrics.jsonl`

## Next

- Isolated restore of `phase63c4b-post-enrich.dump` into **new** empty `football_hub_phase63c4b_restore` (do not drop prior restore DBs).
- Phase 6.3C.4C under **new** tokens `OWNER_PHASE63C4C_*` (plan only). Several remaining clubs are FD-only; do not name-match to AF. Biography enrichment should exit rather than delay matches/frontend.
