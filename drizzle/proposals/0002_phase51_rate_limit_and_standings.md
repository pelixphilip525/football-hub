# Proposed additive migration — Phase 5.1 (NOT applied to primary)

Owner approval required before primary application. Test-branch application may use the SQL below via controlled scripts.

## 1. `system.rate_limit_windows` uniqueness

**Deficiency:** Concurrent cold-window inserts can create duplicate rows for the same `(quota_group_id, window_start, window_seconds)`, weakening minute limits. Application-level `pg_advisory_xact_lock` mitigates this, but a unique index is the final integrity backstop.

```sql
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS rate_limit_windows_group_start_unique
  ON system.rate_limit_windows (quota_group_id, window_start, window_seconds);
```

**Risk:** Existing duplicate rows (if any) must be consolidated before index creation.

## 2. Standings parent uniqueness (optional for Phase 6.1)

**Deficiency:** `statistics.standings` has no unique on `(competition_season_id, stage_id, scope)`. Current standings upserts can duplicate parent snapshots. `standing_rows` already unique on `(standings_id, team_id)`.

**Natural identity (current table):** one *current* standings board per season/stage/scope — not a historical time series.

```sql
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS standings_season_stage_scope_unique
  ON statistics.standings (
    competition_season_id,
    COALESCE(stage_id, '00000000-0000-0000-0000-000000000000'::uuid),
    scope
  );
```

**Note:** Historical snapshot standings need a `snapshot_at` (or similar) column before uniqueness can cover history. Until then, **disable standings import** for Phase 6.1.

## 3. Transfers uniqueness (deferred)

**Natural identity candidates:** `(player_id, to_team_id, effective_date, transfer_type)` with NULLS NOT DISTINCT, or provider external ID via `ingestion.external_entity_ids`.

**Decision:** Keep transfers **unsupported** for initial import. Prefer provider mapping uniqueness first; add composite UNIQUE only after reviewing open-date / loan corrections.

## Status

| Change | Primary | Isolated TEST |
| --- | --- | --- |
| Rate limit unique | Pending approval | May apply in Phase 5.1 integration if clean |
| Standings unique | Pending approval | Not required for 6.1 (import disabled) |
| Transfers unique | Deferred | Deferred |
