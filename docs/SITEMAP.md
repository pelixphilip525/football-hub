# Website sitemap

Baseline ≈ 89 public/admin templates. Use dynamic routes and on-demand rendering — do **not** SSG hundreds of thousands of entity pages at build time.

## Public

| Path | Purpose |
| --- | --- |
| `/` | Dashboard (home) |
| `/matches` | Matches hub |
| `/matches/live` | Live matches |
| `/matches/upcoming` | Upcoming fixtures |
| `/matches/results` | Results |
| `/matches/[matchId]` | Match detail |
| `/matches/[matchId]/lineups` | Lineups / formations |
| `/matches/[matchId]/statistics` | Team & player stats |
| `/matches/[matchId]/h2h` | Head-to-head |
| `/competitions` | Competition discovery |
| `/competitions/[competitionId]` | Competition profile |
| `/competitions/[competitionId]/standings` | Standings |
| `/competitions/[competitionId]/fixtures` | Fixtures/results |
| `/competitions/[competitionId]/statistics` | Rankings |
| `/competitions/[competitionId]/history` | Historical seasons |
| `/competitions/[competitionId]/bracket` | Tournament bracket |
| `/clubs` | Club directory |
| `/clubs/[clubId]` | Club profile |
| `/clubs/[clubId]/squad` | Squad |
| `/clubs/[clubId]/statistics` | Club stats |
| `/clubs/[clubId]/matches` | Club matches |
| `/clubs/[clubId]/transfers` | Transfers |
| `/clubs/[clubId]/history` | History |
| `/clubs/[clubId]/trophies` | Trophies |
| `/national-teams` | National teams |
| `/national-teams/[teamId]` | National team profile (+ tabs as clubs) |
| `/players` | Player directory |
| `/players/[playerId]` | Player profile |
| `/players/[playerId]/career` | Career |
| `/players/[playerId]/statistics` | Statistics |
| `/players/[playerId]/matches` | Match history |
| `/players/[playerId]/transfers` | Transfers |
| `/players/[playerId]/achievements` | Achievements |
| `/players/compare` | Player comparison |
| `/coaches` | Coaches |
| `/coaches/[coachId]` | Coach profile |
| `/stadiums` | Stadiums |
| `/stadiums/[stadiumId]` | Stadium profile |
| `/transfers` | Transfer centre |
| `/statistics` | Football statistics hub |
| `/legends` | Legends |
| `/awards` | Awards & trophies |
| `/history` | Football history |
| `/rivalries` | Rivalries |
| `/news` | News index |
| `/news/[articleId]` | Article |
| `/dream-xi` | Dream XI builder |
| `/calendar` | Football calendar |
| `/search` | Global search |
| `/about` | About |
| `/privacy` | Privacy |
| `/terms` | Terms |
| `/attribution` | Data & media attribution |

## Auth & user

| Path | Purpose |
| --- | --- |
| `/auth/sign-in` | Sign in |
| `/auth/sign-up` | Sign up |
| `/auth/callback` | Auth callback |
| `/profile` | User profile |
| `/favorites` | Favorites |
| `/settings` | Preferences |

## Administration (protected)

| Path | Purpose |
| --- | --- |
| `/admin` | Admin overview |
| `/admin/providers` | Provider registry |
| `/admin/api-keys` | Credential slots (masked) |
| `/admin/api-usage` | Quota & usage |
| `/admin/databases` | DB health/storage |
| `/admin/storage` | R2 monitoring |
| `/admin/imports` | Initial imports |
| `/admin/sync` | Sync controls |
| `/admin/jobs` | Job queue |
| `/admin/data-quality` | Conflicts & review |
| `/admin/media` | Media library |
| `/admin/archives` | Parquet/history |
| `/admin/logs` | Error/ops logs |
| `/admin/backups` | Backup status |
| `/admin/users` | Users |
| `/admin/settings` | System settings |

## Errors

| Path | Purpose |
| --- | --- |
| `/not-found` | 404 |
| `/error` | Error boundary surface |

## Rendering policy

- Dynamic entity routes with caching tags/revalidation
- Live scoreboards from cached snapshots, not direct provider polls per request
- Related detail views share layouts + tab navigation
