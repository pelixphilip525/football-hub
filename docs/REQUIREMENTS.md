# Requirements

## Functional domains

- Live scores, fixtures, results, match details (events, lineups, formations, team/player stats)
- Competitions, standings, brackets, history
- Clubs, national teams, players, coaches, stadiums
- Transfers, injuries/suspensions, careers, legends, awards, rivalries
- News, comparisons, analytics, Dream XI, calendar, search
- Favorites, auth, settings, administration

## Matches module priority

Matches is the first fully integrated public football module after shared UI and dashboard foundations.

## Non-functional

| Area | Requirement |
| --- | --- |
| Scale | Modular monolith; independent sync workers |
| Performance | Server Components by default; caching; pagination; no per-visitor upstream API calls |
| Security | Secrets server-side; admin protection; SSRF-safe media fetch |
| Cost | Operate within free/authorized allowances; no paid infra without approval |
| Data integrity | Canonical IDs; provider mappings; reconciliation; no name-only player matching |
| Honesty | Mock data labeled until integrated; no fabricated facts |

## Constraints

- Do not store large images as Base64 in PostgreSQL.
- Do not permanently store every raw poll response.
- Do not assume Vercel Cron can hit 15s live intervals — use workers.
- Provider responses must be normalized before UI use.
