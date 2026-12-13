# Development roadmap

| Phase | Name | Status |
| --- | --- | --- |
| 1 | Project foundation and architecture | Complete |
| 2 | Infrastructure validation | Complete |
| 3 | Database schema and repository architecture | **Complete** |
| 3.1 | Database optimization and migration validation | Complete |
| 3.2 | Database migration rehearsal and live verification | Complete (recovery path; not production path) |
| 3.3 | Final clean migration rehearsal (standard drizzle-kit only) | Complete |
| 3.4 | Primary database migration and final verification | Complete |
| 4 | API management engine | **Complete** |
| 4.1 | API engine final validation + live smoke | **Complete** |
| 5 | Data ingestion and reconciliation | **Complete** (library + isolated TEST gates; no workers) |
| 5.1 | Production ingestion readiness / integrity validation | **Complete** (writers + atomic quota + preflight; no live import) |
| 5.2 | Backup, quota integrity, initial import preparation | **Complete** |
| 5.3 | Final backup execution and recovery verification | **Complete** (`backupRecoverable=true` for phase53 primary dump) |
| 6.1 | First controlled real football data import | **Complete** (10 API requests; 768 ingestion records; 380 PL fixtures) |
| 6.1.1 | Club profile integrity correction | **Complete** (120 profiles repaired; website/stadium 116; Saudi participation still 0) |
| 6.2 | Primary coverage completion & secondary expansion | **Complete** (19 API requests; PPL/DED current + AF 2024 secondary/Saudi; identity repair; final backup restore-verified in 6.3A) |
| 6.3A | Data integrity + player/coach ingestion preparation | **Complete** (restore OK; competition identity; player/coach writers; TEST benchmarks; 6.3B plan only) |
| 6.3B | First controlled player/coach import | **Complete** (7 EU clubs via AF squads/coaches; 228 players / 13 coaches; Al Nassr quarantined; FD quota exhausted) |
| 6.3C.1 | Integrity audit, quota root cause, multi-row persistence | **Complete** (restore OK; correction plans; bulkPersistPlayers ≥5 players/s TEST; no live API) |
| 6.3C.2 | Player enrichment + Al Nassr observation | **Complete** (corrections + 63/228 enriched + Al Nassr 31; dump restore-verified in 6.3C.3A) |
| 6.3C.3A | Featured club expansion Batch A (12 clubs) | **Complete** |
| 6.3C.3B | Featured club expansion Batch B (10 clubs; 30 cumulative) | **Complete** |
| 6.3C.4A | Player biography enrichment (10 clubs) | **Complete** (64 exact-ID bios; identities remain 951) |
| 6.3C.4B | Second biography batch + position audit | **Complete** (17 new bios; 4 AF requests; 7 missing positions preserved; identities remain 951) |
| 6.3C.4C | Player collection closure + historical prep | **Complete** (211 bios; 30-club milestone closed; `bulkPersistMatches` ready; no production history import) |
| 6.4A | First historical match import | **Complete** (8528 historical matches; dump restore-verified in 6.4B) |
| 6.4B | Secondary European historical matches | **Complete** (5599 matches; dump restore-verified in 6.4C) |
| 6.4C | Brazilian and Saudi historical matches | **Complete** (2372 matches; dump restore-verified in 6.4D.1) |
| 6.4D.1 | UEFA Champions League, Europa League, Conference League | **Complete for cached Champions League main draws** (503 matches after 6.4D.1-F). Europa League and Conference League were not on the free list and were not imported. Both Champions League dumps are restore-verified. |
| 6.4D.2A | National-team identity and dataset verification | Complete as preparation. |
| 6.4D.2B | World Cup and European Championship import | **Complete** (345 fixtures, 62 national teams). The dump was restore-verified in 6.4D.2C.1-R. |
| 6.4D.2C.1 | Recovery verification and quality audit | **Complete as an audit**. Restore was not created in that phase: corrected stressed SQL exceeded 1 decimal GB. |
| 6.4D.2C.1-R | Restore cleanup and international recovery | **Complete**. Four named restore databases dropped. International dump restore-verified. Copa América parser prepared. No production football writes. |
| 6.4D.2C.2 | Copa América import | **Complete**. Production has Copa América 2021 (28) and 2024 (32). Matches 17,787. National teams 66. |
| 6.4D.3A | Club-competition preparation | **Complete as preparation**. The Copa América dump is recoverable. No production club-competition import. |
| 6.4D.3B | Additional club competitions | **Deferred**. No candidate passed the production import gates. |
| 6.4E | Historical statistics and frontend data readiness | **Complete as a read-only audit**. No production football writes and no statistics materialization. |
| 6.5A | Branding media | **Complete with a partial batch**. 11 national-team emblems. No verified competition logo or club crest. |
| 6.5A.1 | Branding identity resolution | **Complete with partial coverage**. 11 national emblems. No additional logo qualified. Branding dump restore-verified. |
| 6.5B | Player photographs | **Complete with partial coverage**. 13 verified Wikidata mappings and 3 licensed portraits. The Phase 6.5B dump was not restore-verified in that phase. |
| 6.5B.1 | Photograph recovery | **Complete with partial coverage**. 7 oversized portraits recovered. 21 new portraits and 29 mappings stored. Isolated restore passed. 879 eligible players remain unqueried. |
| 7 | Shared UI foundation | **Complete as the application shell**. Dark and light tokens, sidebar, mobile navigation, header, placeholders, and auth page styling. Match, club, and player pages are not started. |
| 8 | Dashboard | **Complete as the homepage**. Primary-database archive, match days, derived table, clubs, national teams, players, and stadiums. News and transfers stay hidden until verified rows exist. |
| 9 | Matches | **Complete as the match centre**. Stored match days, filters, and match detail. Events, lineups, and player statistics stay unavailable when no rows are stored. |
| 10 | Competitions | **Complete as the competition centre**. Stored competitions, seasons, derived standings, and round lists. Official standings and a linked bracket are not stored. |
| 11 | Clubs and national teams | **Complete as directories and profiles**. Stored clubs and national teams, observed squads, and coach appointments. Crests, trophies, colours, and confirmed current squads are not stored. |
| 12 | Players and coaches | **Complete as directories and profiles**. Stored players and coaches, observed memberships, and open appointments. Statistics, transfers, achievements, and coaching records are not stored. |
| 13A | Stadiums and statistics | **Complete as directories and calculated statistics**. Stored stadiums and regulation-score metrics. No stadium photographs, coordinates, hosted-match links, player statistics, or coaching records are stored. |
| 13B | Transfers and news | **Complete as directories and dry-run collection**. Zero stored transfers. News sources are registered and disabled. No articles were collected. |
| 13C | Legends, history and awards | **Complete as directories**. Stored seasons are listed. Legends, awards, trophies, champions, and milestones are empty. No trophy provider request ran. |
| 13D | Rivalries | **Complete as a head-to-head explorer**. No verified rivalry designation is stored. Comparisons use stored meetings and regulation scores. |
| 13 | Football modules | Phase 13 directories are in place. Phase 14 is not started |
| 14A | Comparisons and rankings | **Complete as calculated views**. Stored attributes and regulation scores only. No official ranking, rating, or coefficient is stored. |
| 14B | Dream XI | **Complete as a squad builder**. Stored players, existing squad tables, guest drafts, and owner-only private squads. Descriptions persist when the description column is present. No chemistry, price, or rating. |
| 14C | Calendar and favorites | **Complete as stored views**. Month, week, and day calendars, timezone display, ICS download, and session-owned favorites, including coaches and stadiums when those columns are present. |
| 14D | Settings, search, and refinement | **Complete**. `/settings` and grouped search are in place. The additive application migration is applied on the isolated TEST branch only. |
| 14 | Advanced analytics and interactive features | Phase 14 is complete. Phase 15A is complete |
| 15A | Administration foundation | **Complete as a read-only overview**. Server-side administrator list. No automatic grant. Other admin modules stay disabled. |
| 15B | Providers, jobs, and schedules | **Complete as controls**. Read-only reconciliation, dry-run plans, and schedule validation. No provider call, production collection, or scheduler. |
| 15C | Coverage, media, and quality | **Complete as read-only review**. Stored coverage, media inventory, and conflict previews. No production merge, upload, or collection. |
| 15D | Users, backups, logs, and infrastructure | **Complete as read-only operations**. Profiles, backup evidence, redacted logs, and execution policy. No production grant, restore, or migration. |
| 15 | Administration and data-quality management | Phase 15 is complete. Phase 16A.2 activation is complete. Phase 16A.3 has not started |
| 16A.1 | Administrator setup and recovery readiness | TEST and production each have the verified administrator. The pre-migration dump has a clean local restore. A post-migration backup is not approved. |
| 16A.5 | Missing football data collectors | Durable production quota accounting is in place. The post-import dump is clean-restore-verified in `football_hub_postimport_20261212`. The Lask Linz link and retained Champions League replay are applied. Retrieval stays off until a separate approval. The scheduler stays off. |
| 16A.6 | Collector verification and automation shell | The 30-request verification probe is approved and not yet executed. Media retrieval, the worker, and the scheduler stay off production. The post-import dump remains 18,071 matches and 7 official tables. |
| 16B | Automatic cloud collection | The failed run did not reserve quota. The workflow passes `API_FOOTBALL_KEY_01` through `API_FOOTBALL_KEY_03` and stops before HTTP when the secret is absent. Events stay 0 until a run with the secret. |
| 16 | Automation, optimization and production deployment | The site is https://football-hub-iota.vercel.app/. Phase 16B is the cloud collection pass. |

## Phase 3 exit criteria (met)

- Normalized football model across existing logical schemas
- Repositories for core domains with SQL-level filters and bounded queries
- Reliable incremental Drizzle generate (no-change proven)
- Additive migration reviewed (no DROP/TRUNCATE; Phase 2 preserved)
- Clean isolated rehearsal via standard `drizzle-kit migrate` (Phase 3.3)
- Primary migrate via standard `drizzle-kit migrate` (Phase 3.4) — no SQL fallback
- Storage budget gates documented (no auto-delete)
- Tests/docs updated
- Phase 5 complete (ingestion library + TEST gates) — **Phase 6 next**
- Further live/bulk provider traffic requires explicit approval
