# Birth-country architecture proposal (Phase 6.3C.4B)

Status: **proposal only**. No migration executed.

## Current behavior

`core.players` stores a single `place_of_birth` text. API-Football `birth.place` and `birth.country` are concatenated by `composeBirthplace` when both exist. Replay must not append a second country suffix.

Nationality remains a separate `player_nationalities` relationship. Birth country must not be inferred as nationality.

## Proposed additive columns (future phase)

| Column | Type | Notes |
| --- | --- | --- |
| `birth_locality` | text null | City/town from provider |
| `birth_country_id` | uuid null FK `core.countries` | Canonical country |
| `birth_place_raw` | text null | Original provider string |
| Field provenance | existing `ingestion.source_provenance` | Per-field hashes, no rewrite of historical text |

Do not destructively split existing `place_of_birth` values until a dedicated migration and backfill approval exist.
