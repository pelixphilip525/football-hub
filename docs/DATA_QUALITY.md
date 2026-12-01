# Data quality

## Rules

- No fabricated football facts
- Label mock UI data until backend integration
- Preserve incompatible stat definitions per provider rather than false homogenization
- Phase 4 fallback explicitly refuses blind player/team statistics substitution across providers
- Track provenance on records
- Send conflicts and uncertain matches to review queues

## Metrics (admin)

Imported / updated / unchanged / duplicates prevented / unresolved conflicts / freshness / coverage / failed jobs.

## Media quality

Verify license and modification rights before download. Store checksums, dimensions, license, source URL. Reject SSRF-prone URLs; enforce size/timeouts.

## Phase 3 identity quality

- Provider uniqueness enforced in `ingestion.external_entity_ids`
- Conflicting remaps throw and should land in `data_conflicts`
- Entity merges are recorded in `entity_merges` (reversible flag)
- Do not fabricate missing transfer fees — use `fee_undisclosed` / null amounts

## Phase 5 validation statuses

`validateCanonical` returns `valid` | `invalid` | `warning` per entity kind (e.g. home=away match rejected). Validation is advisory before merge — destructive writes still require merge/upsert policy approval.

## Phase 5 merge rules (implemented)

- Never overwrite known scalars with `null` unless explicit verified correction
- Reject stale score/stat updates when `incomingObservedAt` predates stored observation time
- `verifiedCorrection: true` allows intentional corrections (scores, names)
- Player matching **requires** identity signals beyond display name (DOB, external id, club context)
- Conflicting external ID remaps → `ingestion.data_conflicts` (no silent remap)
