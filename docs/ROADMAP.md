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
| 12 | Players and coaches | Not started |
| 13 | Remaining football modules | Not started |
| 14 | Advanced analytics and interactive features | Not started |
| 15 | Administration and data-quality management | Not started |
| 16 | Automation, optimization and production deployment | Not started |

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
