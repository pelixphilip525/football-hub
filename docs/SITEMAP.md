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
| `/players/[slug]` | Player profile. Career, statistics, matches, transfers, achievements, and gallery are sections on this page. |
| `/coaches` | Coach directory |
| `/coaches/[slug]` | Coach profile. Career, record, achievements, and gallery are sections on this page. |
| `/stadiums` | Stadium directory |
| `/stadiums/[slug]` | Stadium profile. Clubs, matches, history, and gallery are sections on this page. |
| `/statistics` | Calculated statistics from stored regulation scores |
| `/transfers` | Transfer centre. Reads `history.transfers`. Filters appear only when stored values support them. |
| `/transfers/[id]` | Transfer detail. Canonical UUID. 404 when the id is not stored. |
| `/legends` | Legends. Only an explicit stored designation. A player record is not a legend. |
| `/legends/[id]` | Legend profile. 404 when the designation is absent. |
| `/awards` | Awards and trophies from stored rows. |
| `/awards/[slug]` | Award or trophy detail. |
| `/history` | Competition archives, milestones, and verified finished matches for a chosen year. |
| `/history/[slug]` | Stored seasons for one competition. A champion is shown only when stored. |
| `/rivalries` | Rivalry directory and head-to-head explorer. A stored match is not a rivalry name. |
| `/rivalries/[slug]` | Two stored teams, ordered by slug. Statistics use regulation scores. |
| `/comparisons` | Comparison centre. Two different stored entities. |
| `/comparisons/[kind]/[slug]` | Shareable pair. Kind is player, club, national, coach, or stadium. |
| `/rankings` | Team rankings calculated from stored regulation scores. Not an official ranking. |
| `/rivalries` | Rivalries |
| `/news` | News centre. Metadata only. Sources stay disabled until permission is verified. |
| `/news/[id]` | Article. 404 while no article is stored. |
| `/dream-xi` | Dream XI home. Lists only the signed-in user's squads. |
| `/dream-xi/new` | New squad. Guest drafts stay in the browser. |
| `/dream-xi/[id]` | Saved squad. Private rows are visible only to the owner. |
| `/dream-xi/[id]/edit` | Owner-only editor. |
| `/calendar` | Month, week, and day views of stored matches. Query params keep the date, timezone, competition, team, and favorites filter. |
| `/calendar/export` | ICS download of eligible stored upcoming fixtures. Not a live subscription. |
| `/search` | Grouped search of stored clubs, national teams, players, coaches, stadiums, competitions, matches, transfers, news, legends, archives, awards, and rivalries. |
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
| `/favorites` | Signed-in favorites, grouped by clubs, national teams, players, competitions, and matches. |
| `/settings` | Signed-in account preferences, password, privacy notes, and sign-out. Guests are redirected to sign-in. |

## Administration (protected)

| Path | Purpose |
| --- | --- |
| `/admin` | Signed-in administrator overview. Guests redirect to sign-in. Other accounts are denied. |
| `/admin/providers` | Provider cards, read-only credential reconciliation, and quota usage. |
| `/admin/providers/status` | Administrator JSON counts. Guests receive 401 and other accounts receive 403. |
| `/admin/api-keys` | Not a separate page. Credential references are on `/admin/providers`. |
| `/admin/api-usage` | Not a separate page. Quota usage is on `/admin/providers`. |
| `/admin/databases` | DB health/storage |
| `/admin/storage` | R2 monitoring |
| `/admin/imports` | Initial imports |
| `/admin/sync` | Sync controls |
| `/admin/jobs` | Dry-run collection plans and stored job history. Production execution stays disabled. |
| `/admin/jobs/[id]` | Stored job status, redacted checkpoint, and execution history. |
| `/admin/schedules` | Schedule validation. No scheduler is enabled. |
| `/admin/coverage` | Stored coverage, known denominators only, and dry-run links. |
| `/admin/coverage/status` | Administrator JSON coverage states. |
| `/admin/media` | Stored media inventory, attribution, and dry-run collection plans. |
| `/admin/media/[id]` | One asset, its license, and its entity links. Private object URLs are not shown. |
| `/admin/quality` | Suspected candidates and confirmed conflict rows. |
| `/admin/quality/[id]` | Conflict evidence and a resolution preview. Production merges stay disabled. |
| `/admin/data-quality` | Not a separate page. Review is on `/admin/quality`. |
| `/admin/archives` | Parquet/history |
| `/admin/infrastructure` | Recorded configuration, migration status, and execution policy. Production execution stays disabled. |
| `/admin/users` | Neon application profiles. Authentication accounts are not queried. |
| `/admin/users/[id]` | One profile and a grant or revoke preview. Nothing is written. |
| `/admin/backups` | Recorded backup evidence. |
| `/admin/backups/[id]` | Checksum, restore evidence, and a recovery plan that does not create a database. |
| `/admin/logs` | Stored logs and job runs, with secrets redacted. |
| `/admin/settings` | Administration execution policies. Account preferences stay on `/settings`. |

## Errors

| Path | Purpose |
| --- | --- |
| `/not-found` | 404 |
| `/error` | Error boundary surface |

## Rendering policy

- Dynamic entity routes with caching tags/revalidation
- Live scoreboards from cached snapshots, not direct provider polls per request
- Related detail views share layouts + tab navigation
