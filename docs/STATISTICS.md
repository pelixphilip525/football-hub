# Historical statistics

Phase 6.4E calculates statistics in the application. It does not store them in production tables.

## Semantics

- League tables, team summaries, recent form, and head-to-head use the regulation score.
- A result after extra time is a separate semantic. It is not the default league result.
- Shootout goals are never ordinary goals. A shootout does not turn a regulation draw into a league win.
- Advancement and two-leg aggregates stay unavailable unless both legs and a retained source are present. `stage_id` stays null where the database has no stage.
- Awarded matches count only when a regulation score is stored.
- Scheduled, postponed, cancelled, abandoned, and live matches are excluded.
- A missing score stays missing. It is not rendered as 0–0.

`src/lib/ingestion/derived-match-stats.ts` remains the existing extra-time-coalesced SQL for its current callers. `src/lib/statistics/historical.ts` is the regulation calculation used by this phase. Calculation version `6.4e.1`.

## What a response must say

Every derived response carries availability, coverage, eligible and excluded counts, missing evidence, a source reference, the data as-of time, the calculation version, and known limits. The calculation clock is not the freshness of the football data.

Derived standings are not official. Competition-specific tie-breakers and points deductions are not reconstructed. Split regular-season, championship, and relegation groups are not combined.

## Availability

Player goals, assists, minutes, ratings, and disciplinary totals are `not_collected`. A club membership is not an appearance. Coach win percentage stays unverified. A null appointment end date is not a current manager. Four clubs currently have more than one open appointment.

## Cache

Cache keys include the calculation version, entity identifiers, and filters (`cacheKey`). Nothing is written to Redis or to a production statistics table. A future authorized ingestion must change the source revision in the key.
