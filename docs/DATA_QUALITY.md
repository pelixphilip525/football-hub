# Data quality

## Rules

- No fabricated football facts
- Label mock UI data until backend integration
- Preserve incompatible stat definitions per provider rather than false homogenization
- Phase 4 fallback explicitly refuses blind player/team statistics substitution across providers
- Track provenance on records
- Send conflicts and uncertain matches to review queues
- Optional player fields (DOB, nationality, height, preferred foot, position) may remain null; frontend must use `available | unavailable | unverified | not_collected` (`src/lib/frontend/data-availability.ts`) and must never render missing statistics as zero
- Seven players with FD `position=null` are an accepted coverage gap, not a data-quality failure

## Metrics (admin)

Imported / updated / unchanged / duplicates prevented / unresolved conflicts / freshness / coverage / failed jobs.

## Media quality

Verify license and modification rights before download. Store checksums, dimensions, license, source URL. Reject SSRF-prone URLs; enforce size/timeouts.

## Phase 3 identity quality

- Provider uniqueness enforced in `ingestion.external_entity_ids`
- Conflicting remaps throw and should land in `data_conflicts`
- Entity merges are recorded in `entity_merges` (reversible flag)
- Do not fabricate missing transfer fees — use `fee_undisclosed` / null amounts
- Phase 6.3A: competition identity is geography-qualified; player merges require DOB (name-only rejected); open `data_conflicts` are not auto-resolved
- Phase 6.3B: no auto identity merges; German Bundesliga still incorrectly associated with AT (Bayern imported by club UUID); AF 307/1374 remain open; Al Nassr slice quarantined; AF squads leave player nationality/DOB null rather than fabricating; memberships use observation date with null `competition_season_id`
- Phase 6.3C.1: Bundesliga correction dry-run (country_id + canonical_key); AF 307/1374 live mappings are singular while conflict rows retain dual-entity evidence; some clubs have multiple open `head_coach` appointments from AF career payloads — role/current-status cleanup needed under future approval

## Phase 5 validation statuses

`validateCanonical` returns `valid` | `invalid` | `warning` per entity kind (e.g. home=away match rejected). Validation is advisory before merge — destructive writes still require merge/upsert policy approval.

## Phase 5 merge rules (implemented)

- Never overwrite known scalars with `null` unless explicit verified correction
- Reject stale score/stat updates when `incomingObservedAt` predates stored observation time
- `verifiedCorrection: true` allows intentional corrections (scores, names)
- Player matching **requires** identity signals beyond display name (DOB, external id, club context)
- Conflicting external ID remaps → `ingestion.data_conflicts` (no silent remap)

## Phase 6.1 import quality notes

- No identity conflicts recorded during controlled import
- Historical OF fixtures use `kickoff_precision=date` (time field deferred)
- FT/HT scores present for all 380 PL 2024/25 matches after writer fix + cached backfill
- England/Scotland stored as regions under ISO country `GB` (no invented association ISO codes)
- Replay of three countries reported unchanged — duplicate prevention OK

## Phase 6.1.1 club profile quality

- Club identities (120) and club profiles (120) are now aligned; `club_profiles.team_id` uses `teams.id`
- Recovered website URLs: 116/120 from cached football-data payloads (no new API calls)
- Recovered stadium relationships: 116/120 via provenance `venue:{code}:{teamExternalId}` (validated; 0 mismatches)
- City left null (0/120) — no reliable city field in permitted cached payloads
- Four OpenFootball-only clubs have null website and null stadium by design
- Saudi Pro League still has **0** club participation rows (known coverage gap; not fabricated)

## Phase 6.2 quality / coverage notes

- Historical PL 2024/25: 380 matches imply **20** distinct clubs; only **4** participation rows exist today → dry-run proposes **16** idempotent inserts (no API)
- Do not equate current PL 2026/27 participants with 2024/25 historical participants
- Secondary league availability must stay honest: FD cache confirms PPL+DED only

## Phase 6.4C quality notes

- Brazil 2022–2025: 20 clubs and 380 fixtures each. Saudi 2022/23: 16 clubs and 240 fixtures. Saudi 2023/24 and 2024/25: 18 clubs and 306 fixtures.
- Existing Saudi season label `2024` still has 18 participants. The imported 2024–25 season is a separate competition season.
- All 2372 new matches have exact UTC kickoffs and source `round_name`. No European round backfill and no kickoff-precision repair.
- 726 pre-existing fixtures still have no verified FT result. They were not updated.
- Calculated tables remain unofficial. `derived-match-stats.ts` counts only finished or awarded matches with non-null FT scores.

## Phase 6.4B quality notes

- 134 Big-5 2025–26 matches remain scheduled with null FT because OpenFootball payloads have no score.
- 380 PL 2024/25 exact-midnight labels audited and deferred (no kickoff repair token).
- Frontend must not show midnight/`date` as a confirmed kickoff (`formatMatchKickoff`).
- OF `round` fields on match objects were not persisted in this import (extractor initially used `rounds[]` only); fixtures were still keyed by date so split-stage pairs did not collapse.
- Calculated tables are not official standings; split-stage points rules are not applied.

## Phase 6.4A quality notes

- Production identities preserved: 951 players, 68 coaches, 380 PL 2024/25 match UUIDs and FT scores.
- Historical import: 8908 matches, 0 duplicate fixtures/mappings, 0 missing club profiles, 0 orphan match teams.
- Calculated tables are not official standings (`CALCULATED_TABLE_WARNINGS`). Form/H2H SQL is read-only.
- Existing 380 kickoff_precision=exact midnight values are **not** source-supported; repair requires a separate approval.
- New dump is not recoverable until isolated restore. 4C dump remains the last restore-verified backup.
- Incomplete restore DBs (0 FKs) are not marked recoverable and were not dropped.
