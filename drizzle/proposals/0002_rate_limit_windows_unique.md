# Proposed additive migration — rate_limit_windows UNIQUE only

**Status:** Pending owner approval for primary. Not bundled with standings/transfers changes.

## Deficiency

Primary schema (`0001`) has only a non-unique index:

`rate_limit_windows_group_start_idx (quota_group_id, window_start)`

There is **no** UNIQUE on `(quota_group_id, window_start, window_seconds)`.

## Is it mandatory for Phase 6.1?

**No — not mandatory** if production traffic exclusively uses `createSqlStore` paths that:

1. Take `pg_advisory_xact_lock` per quota group / rate window inside a transaction.
2. Use `tryReserveDailyAndMinute` for coordinated daily+minute reservation.
3. Reject memory-store fallback.

Under those conditions, concurrent workers cannot double-count a minute window even without a UNIQUE index.

**Yes — recommended** as defense-in-depth against:

- Future code paths that call raw inserts.
- Accidental bypass of SqlStore.
- Duplicate rows if advisory locks are omitted.

## Smallest additive SQL

```sql
-- Pre-check (must return 0 rows before CREATE UNIQUE INDEX):
SELECT quota_group_id, window_start, window_seconds, COUNT(*)
FROM system.rate_limit_windows
GROUP BY 1, 2, 3
HAVING COUNT(*) > 1;

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS rate_limit_windows_group_start_seconds_unique
  ON system.rate_limit_windows (quota_group_id, window_start, window_seconds);
```

Then mirror in Drizzle schema as `uniqueIndex(...)` and generate `0002_…` via drizzle-kit on an isolated branch rehearsal only.

## Preserve

- Do not modify `0000_phase2_schemas.sql` or `0001_phase3_football_schema.sql`.
- Do not include standings/transfers UNIQUEs in this migration.

## Apply order

1. Duplicate check on primary (read-only).
2. Isolated branch generate + migrate rehearsal.
3. Owner approval.
4. Primary apply.
