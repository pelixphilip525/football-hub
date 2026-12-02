# Progress tracker

Last updated: 2026-12-02

## Current phase

**Phase 6.3C.4A — player biography enrichment (10 clubs)** — **Complete**

## Phase 6.3C.4A summary

| Item | Result |
| --- | --- |
| C.3B backup restore | `phase63c3b-post-import.dump` SHA `8e5bdab8c8f363170ca15dae70da3ae6c604d2387afe4c9b3b2d381dc1aa2025` → `football_hub_phase63c3b_restore_b` — **backupRecoverable=true** |
| Scope | 10 clubs, **327** existing memberships; **no new player identities** (951 preserved) |
| AF `/players` | 10 live requests (season 2024, `paging.total=1`, 20 results/club); resume **0** additional |
| Exact-ID matches | 64 of 200 returned bios; 136 historical unmatched (not created) |
| Enriched | **64** players: DOB/birthplace/height/weight 60→**124**; distinct nationality 60→**109** |
| Preferred foot | still **0** (AF payload does not expose it) |
| Positions | 7 players still lack a position — **all outside approved clubs**; no invented repairs |
| Coaches | 68 identities / 41 appointments unchanged; 4 teams with multiple open head coaches (read-only) |
| Storage | 17,711,104 → 17,809,408 bytes (~+96 KiB) / 5 MiB |
| Backup | `postgres/2026-12-02/phase63c4a-post-enrich.dump` SHA `51c0570a7aeb851ac06ad77aedb64e8f5e6a2352b09dec32242ed9afd1ffe038` — isolated restore pending |

Evidence: `docs/ops/phase63c4a-import-evidence.json`, `docs/ops/phase63c4a-player-completeness.json`, `docs/ops/phase63c4a-coach-integrity-audit.json`, `docs/ops/phase63c4a-phase63c3b-restore-evidence.json`, `docs/ops/phase63c4a-club-metrics.jsonl`

## Next

- Isolated restore of `phase63c4a-post-enrich.dump` into a **new** empty DB (do not overwrite `football_hub_phase63c3b_restore_b`).
- Phase 6.3C.4B under **new** tokens `OWNER_PHASE63C4B_*` (plan only; do not repeat identical AF 2024 pages for C.2 clubs).
