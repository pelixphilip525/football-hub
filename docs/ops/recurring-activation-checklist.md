# Recurring collection activation

The larger daily policy is off until every item below is true. Do not add `OWNER_COLLECTION_BUDGET_APPROVAL` before that.

## Already true

- Fixture `af:837992` stays in the events checkpoint and is not requested again.
- Exact Football-Data request ids from 2026-12-12 stay skipped. A newer date window is not treated as already collected.
- Current-results and official-standings stay enabled. Pause remains emergency-only.
- GitHub Actions runs one job at 06:15 UTC with a 15-minute timeout.
- API-Football events, lineups, team statistics, and player statistics run one fixture at a time. The failed `ids` batch is not used.
- The daily attempt counter resets on the UTC date. Completed fixture ids are kept.
- Storage above 90% of 1,000,000,000 bytes stops the run before a provider call.
- Missing `API_FOOTBALL_KEY_01` stops before a provider call.

## Still required before the larger policy

1. Owner sets GitHub secret `OWNER_COLLECTION_BUDGET_APPROVAL` to `OWNER_COLLECTION_BUDGET_OK`.
2. Owner sets `OWNER_FOOTBALL_SYNC_PRODUCTION_APPROVAL` to `OWNER_FOOTBALL_SYNC_PRODUCTION_OK`.
3. Owner sets `FOOTBALL_DATA_KEY_01`. The three Football-Data keys share one account.
4. The production host, recovery evidence, and accepted capacity file still pass inside `scripts/football-sync.ts`.
5. Schedules are not paused.

Until those are set, the workflow records the blockers and makes no Football-Data request.

## Automatic limits

- One run: at most 4 API-Football calls (events, then lineups, team statistics, and player statistics if room remains). Unapproved daily cap stays 8. Approved daily cap is 32, still sliced to 4 calls per run.
- After approval: one Football-Data results request and one standings request per run.
- Media stays at zero cloud requests. The completed 100-request pass is recorded only in a local checkpoint, so a fresh Actions runner cannot prove those requests and must not start another pass. Discovery, metadata, and downloads are all counted when that collector runs.
- Players, squads, coaches, transfers, clubs, and national teams stay at zero until a missing target is already stored. No category is filled with fabricated records.
- GitHub Actions: one 15-minute job each day is at most about 450 minutes in a month, inside the 2,000-minute free tier.
- Neon: one short daily session. Collection stops at the 90% storage gate.
- R2: no new recurring media bytes until the media checkpoint is durable. A later approved 25 MB/day cap is about 750 MB in a month.

## Usage estimate

| Resource | Unapproved daily run | After the four approvals |
| --- | --- | --- |
| API-Football | up to 4 calls, shared daily cap 8 | up to 4 calls, shared daily cap 32 |
| Football-Data | 0 | 2 |
| GitHub Actions | at most 15 minutes | at most 15 minutes |
| Neon storage | existing database, stop at 900,000,000 bytes | same |
| R2 | 0 new bytes | 0 until media checkpoint is durable |
