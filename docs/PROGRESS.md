# Progress tracker

Last updated: 2026-12-11

## Current phase

**Phase 11 — Clubs and national teams** — `/clubs` and `/national-teams` list stored teams, and `/clubs/[slug]` and `/national-teams/[slug]` open a profile. 404 clubs and 66 national teams are stored. Club crests, colours, founded years, trophies, and transfers are not stored. 11 national-team emblems are stored and are not replaced by country flags. Squad rows are observed memberships dated 2026-12-02 with no season, not a confirmed current squad. An open coach appointment is not labeled as the confirmed manager. Primary domestic leagues are England, Spain, Italy, Germany, France, Brazil, and Saudi Arabia. Secondary domestic leagues are Portugal, Netherlands, Türkiye, Scotland, Belgium, and Austria. Quality suite: 349 tests passed, lint passed, production build passed, migration check reported no change, and primary migration verify passed. Phase 12 has not started.

**Phase 10 — Competition centre** — `/competitions` lists stored competitions and `/competitions/[slug]` opens a season. The current empty season stays distinct from the latest season with results. League tables are calculated from regulation scores and labeled as calculated. Knockout rounds are grouped from stored matches because matches are not linked to stages. Quality suite: 344 tests passed, lint passed, production build passed, migration check reported no change, and primary migration verify passed.

**Phase 9 — Match centre** — `/matches` browses stored match days and `/matches/[id]` shows a stored fixture. Historical days are labeled as history. Events, lineups, player statistics, and official standings stay unavailable when those rows are absent. Quality suite: 339 tests passed, lint passed, production build passed, migration check reported no change, and primary migration verify passed.

**Current-season sync** — `npm run football:sync` plans Football-Data.org requests for the verified free-list leagues. Unmapped provider matches are no longer skipped as `match_not_stored`. Inserts, score and status updates, and recovery of an existing fixture go through `bulkPersistMatches`, which keeps a verified finished score when the incoming payload has no scores. A team is reused from a Football-Data.org club or national-team mapping, recovered only when the exact name and country code agree, deferred when the name is ambiguous or country is unverified, and created only when no candidate exists. Official standings are written to `statistics.standings` only when the competition season exists and every team resolves. Dry-run is the default. `--apply` requires `OWNER_FOOTBALL_SYNC_APPROVAL=OWNER_FOOTBALL_SYNC_OK` and `--target=isolated_test`. `FOOTBALL_SYNC_BACKUP_RECOVERABLE=1` is not accepted as recovery proof. The latest restore evidence is `phase65b1-player-photographs.dump`, SHA-256 `3c30e794cb5a5189de9139b6f9de1ee7e8e715b25dbd5ee5df57cd80124f1b9d`, restored to `football_hub_phase65b1_player_media_restore`. Targeted unit tests passed. Direct TCP port 5432 to the TEST host times out from this network, so the sync command uses the Neon WebSocket pool. A repeated isolated TEST run of `football_data:PL:results:2026-11-22:2026-12-20` skipped 23 unchanged fixtures and inserted 10 new ones. Resume then sent no provider request. Primary match count stayed 17787. Production apply requires `OWNER_FOOTBALL_SYNC_PRODUCTION_APPROVAL=OWNER_FOOTBALL_SYNC_PRODUCTION_OK`, `--target=production`, and a fresh Neon console capacity reading. The 2026-12-11 Neon console reading accepts `docs/ops/football-sync-capacity.json`. Billing period, project-wide billable storage, and the TEST and restore storage dashes remain unavailable. One production results request, `football_data:PL:results:2026-11-27:2026-12-25`, has been applied. Primary matches are 17,817. Replay and a post-import backup have not been run.

**Phase 8 — Homepage** — the public homepage reads the primary Neon database. It shows the stored archive, match days, a derived league table, competitions, clubs, national teams, players, and stadiums. Verified portraits and emblems are served from this app. Missing crests, logos, and stadium photographs use placeholders. Live, today, and future sections stay hidden because those records are not stored. News and transfers are omitted because no verified rows exist. No current-season synchronization command exists. Quality suite: 331 tests passed, lint passed, production build passed, migration check reported no change, and primary migration verify passed. Phase 9 has not started.

**Phase 7 — Frontend foundation** — application shell, dark and light tokens, navigation, media placeholder, and authentication page styling are in place.

**Media collector** — eight previously unchecked players were tested with the existing identity rules. Three verified Wikidata links were stored. Four licensed Commons portraits were stored. One verified player has no Commons image. API-Football and Football-Data.org remain disabled for image storage. Phase 6.5C has not started.

**Phase 6.5B.1 — Player photograph recovery** — **Complete with partial coverage**. Seven oversized portraits were recovered from official Wikimedia thumbnails. Twenty-one new licensed portraits and 29 additive Wikidata mappings were stored. The new dump was restored and is recoverable. Phase 6.5C has not started.

## Phase 6.5B.1 summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE65B1_MEDIA_OK`, `OWNER_PHASE65B1_IDENTITY_OK`, `OWNER_PHASE65B1_IMPORT_OK`, `OWNER_PHASE65B1_RESTORE_OK`, plus backup dump and upload `YES`. Earlier phase tokens are rejected. |
| Targets | Primary `ep-blue-frog-bi1rmaxd`, TEST `ep-holy-rice-bimtgatl`, restore `ep-tiny-waterfall-bin0r4v4`. `ep-dark-tooth-bi64z5tf` is rejected. |
| Inventory reconciliation | The 46,538,752-byte gap is the six template databases, 46,596,096 bytes, minus 40,960 of TEST growth and 16,384 of unassigned size movement. Branding and Copa América restores are still present. |
| Photographs | 7 of 7 oversized originals recovered through official thumbnails. 21 new portraits stored. Total player photographs 24. Media assets and associations 35. The original 11 emblems and 3 portraits remain. |
| Identity | 40 additional players queried. Verified composite 29. Verified exact 0. Deferred 11. New Wikidata mappings 29. |
| Requests | 74. Failed 12, all transient. Retries 6. 26 of 100 remain. Earlier phase ledgers were not changed. |
| Storage | Primary SQL 58,777,600 → 58,867,712 (+90,112). TEST SQL 24,707,072 → 24,756,224 (+49,152). New optimized R2 bytes 586,828. |
| Backup | `postgres/2026-12-04/phase65b1-player-photographs.dump`, 8,215,970 bytes, SHA-256 `3c30e794cb5a5189de9139b6f9de1ee7e8e715b25dbd5ee5df57cd80124f1b9d`. |
| Restore | `football_hub_phase65b1_player_media_restore`, 51,593,216 bytes. 78 tables, 114 foreign keys, both migration hashes. `backupRecoverable` is true. 35 of 35 R2 objects matched separately. |
| Quality | Lint, typecheck, build, `db:verify`, and `db:check-generate` passed. Full suite: 47 files, 317 tests, 0 failed. |

## Phase 6.5B summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE65B_MEDIA_OK`, `OWNER_PHASE65B_IDENTITY_OK`, `OWNER_PHASE65B_IMPORT_OK`, plus backup dump and upload `YES`. Phase 6.5A and 6.5A.1 tokens are rejected. No restore, merge, or cleanup token. |
| Targets | Primary `ep-blue-frog-bi1rmaxd`, TEST `ep-holy-rice-bimtgatl`, restore `ep-tiny-waterfall-bin0r4v4`. `ep-dark-tooth-bi64z5tf` is rejected. |
| Baseline | 951 players, 19,807 mappings, 20,026 provenance rows, 11 media assets, 0 player photographs. Primary SQL 58,769,408. Football digests matched. |
| Inventory | 541,335,552 before writes. 541,458,432 after the quality suite. Stressed reserve 180,195,292. Console evidence reused from 2026-12-03 16:32 UTC-8. R2 account usage remains unavailable. |
| Identity | 951 players inspected. 32 queried. Verified composite 13. Verified exact 0. Ambiguous 0. Conflicting 0. Insufficient 19. |
| Photographs | 3 imported. 7 downloads rejected because the original exceeded 2,000,000 bytes. 3 files had unresolved subject attribution. License rejections 0. |
| Storage | Primary SQL 58,769,408 → 58,777,600 (+8,192). New R2 bytes 64,976. Media assets 14. Mappings 19,820. Provenance 20,042. |
| Requests | 37. Failed 19. Retries 10. 163 of 200 remain. The Phase 6.5A ledger was not changed. |
| Replay | New mappings 0. New uploads 0. Three existing objects were verified. |
| Backup | `postgres/2026-12-04/phase65b-player-photographs.dump`, SHA-256 `d2cb20517c777d0de13a7bd06ac9b1cfa8f029a4f4a49b5f66687d6793df9922`, 8,197,643 bytes. `backupRecoverable` is false. The branding dump stays recoverable. |
| Retention | Read-only inventory only. Nothing was deleted. |
| Quality | Lint, typecheck, build, `db:verify`, and `db:check-generate` passed. Full suite: 46 files, 310 tests, 0 failed. Both migration hashes are unchanged. |

## Phase 6.5A.1 summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE65A1_MEDIA_OK`, `OWNER_PHASE65A1_IDENTITY_OK`, `OWNER_PHASE65A1_IMPORT_OK`, and `OWNER_PHASE65A1_RESTORE_OK`. Phase 6.5A tokens are rejected. |
| Baseline | Production counts match, including 17,787 matches, 19,807 external mappings, 20,026 provenance rows, and 11 media assets. Primary SQL remains 58,769,408 bytes. |
| Inventory | 536,412,160 bytes. Stressed reserve 70,056,448 bytes with the remaining SQL ceilings and a 75 MiB restore allowance. |
| Console | Owner screenshots supplied 2026-12-03 16:32 UTC-8. Free plan, $0, 1 GB per project, 100 compute hours, 10 branches, 3 branches. Production storage 82.86 MB. Compute 4.13, 1.26, and 1.42 CU-hours. TEST and restore expire in 12 days. |
| Restore | `football_hub_phase65a_branding_restore` on `phase53-restore-verify`. SQL 51,396,608 bytes. 78 tables, 114 foreign keys, 11 licensed assets. `backupRecoverable` is true. The dump does not contain the image bytes. |
| Identity | 17 competitions, 100 clubs, and 66 national teams. Verified exact 0. Verified composite 0. Not found 117. Insufficient evidence 66. No production mapping or media write. |
| Requests | Cumulative 54. Additional 19. Failed 5. Retries 5. Remaining 146. |
| Objects | The existing 11 objects were downloaded again and their SHA-256 values matched. New objects 0. |

## Phase 6.5A summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE65A_MEDIA_OK` and `OWNER_PHASE65A_IMPORT_OK`, plus backup dump and upload `YES`. Earlier tokens are rejected. |
| Targets | Primary `ep-blue-frog-bi1rmaxd`, TEST `ep-holy-rice-bimtgatl`, restore `ep-tiny-waterfall-bin0r4v4`. |
| Identity | Wikidata had no exact `football-data.org team ID` or competition-id property label, so clubs and competitions were not matched by name. FIFA code `P3441` was used only when exactly one item was a men's national team. |
| Import | 11 national emblems uploaded to `football-hub-media` and linked. Iran and Mexico files were country flags and were not uploaded. Competition logos 0. Club crests 0. |
| Football rows | Matches remain 17,787. Regulation scores, clubs, players, and coaches are unchanged. UUID and score digests match the preflight. |
| Storage | Primary SQL 58,662,912 → 58,769,408 (+106,496). 11 R2 objects, 188,764 bytes. TEST SQL 24,166,400 → 24,395,776 (+229,376). |
| Requests | 35 external media requests, 5 failed, 5 retries. 165 of 200 remain. |
| Backup | `postgres/2026-12-04/phase65a-football-branding.dump`, SHA-256 `c59307d6fbd4b3fb37791ddaa62ecfb594eafaf51f69bd9d141a5c8bce4364df`, 8,193,352 bytes. Download checksum matches. `backupRecoverable` stays false. The Copa América restore remains the latest verified recovery. |
| Quality | The first full suite lost the TEST connection and is not green. The pre-import suite then passed 44 files and 297 tests, plus lint, typecheck, build, `db:verify`, and `db:check-generate`. |

## Phase 6.4E summary

| Item | Result |
| --- | --- |
| Approval | `OWNER_PHASE64E_AUDIT_OK`. Earlier tokens are rejected. Production writes, corrections, materialization, cleanup, a new restore, and provider requests are not authorized. |
| Targets | Primary `ep-blue-frog-bi1rmaxd`, TEST `ep-holy-rice-bimtgatl`, restore `ep-tiny-waterfall-bin0r4v4`. `ep-dark-tooth-bi64z5tf` is rejected. |
| Baseline | 27 countries, 18 competitions (17 active), 78 competition seasons, 404 clubs, 66 national teams, 17,787 matches, 17,052 regulation scores, 735 missing regulation scores, 951 players, 68 coaches, 19,807 mappings, 20,015 provenance rows, 78 tables. Primary SQL 58,662,912. TEST SQL 23,977,984. |
| Capacity | Measured inventory 535,797,760. The earlier 535,789,568 figure was an estimate. Stressed bytes 803,696,640. Stressed reserve 196,303,360 against 1 decimal GB. December 3 Console readings are same-day evidence, not a live measurement. |
| Backup | Existing Copa América dump remains recoverable. It was not restored again. Restore SQL remains 51,331,072. |
| Scores | 726 missing regulation scores are scheduled domestic fixtures. 9 are finished European Championship fixtures. |
| Kickoffs | Premier League 2024/25 has 380 exact UTC-midnight timestamps. Precision correction is proposed and not applied. |
| Shootouts | Four Champions League rows remain `insufficient_evidence`. |
| Statistics | Regulation calculations live in `src/lib/statistics/`. Version `6.4e.1`. They are not written to production. |
| Queries | Season aggregates use the competition-season index. Database execution is about 3 ms. Client round trip is about 250 ms after the first call. Player prefix search scans 951 rows in 0.266 ms. No index was added. |
| Corrections | None executed. |
| Quality | Lint, typecheck, build, `db:verify`, and `db:check-generate` passed. Full suite: 43 files, 288 tests, 0 failed. TEST SQL 23,977,984 → 24,166,400 (+188,416) from live tests. Primary SQL stayed 58,662,912. |

## Phase 6.4D.3A summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64D3A_API_OK` and `OWNER_PHASE64D3A_RESTORE_OK`. Earlier tokens are rejected. Cleanup and production import are not authorized. |
| Targets | Primary `ep-blue-frog-bi1rmaxd`, TEST `ep-holy-rice-bimtgatl`, restore `ep-tiny-waterfall-bin0r4v4`. `ep-dark-tooth-bi64z5tf` is rejected. |
| Baseline | Production counts match, including 17,787 matches, 17,052 regulation scores, 66 national teams, and 404 clubs. External mappings 19,807. Provenance 20,015. Primary SQL 58,662,912. TEST SQL 23,724,032. |
| Capacity | Inventory 484,204,544. Projected 568,090,624 with 5 MiB TEST growth and a 75 MiB restore ceiling. Stressed reserve 147,864,064. December 3 Console readings are same-day evidence, not a live measurement. |
| Restore | `postgres/2026-12-03/phase64d2c2-copa-america-history.dump`, SHA-256 `cce3d3feecf914a1ddfe70673009ad582984a94b535b276584b2c3882014bc1a`, 8,187,307 bytes. Restore SQL 51,331,072. `backupRecoverable=true`. |
| Sources | 15 discovery, 12 retrieval, 2 failed, 11 requests remaining. Club World Cup 2025 parsed to 64 fixtures and 33 participants, short of the 63/32 target. Libertadores 2025 text has 155 fixtures and 6 deferred scores. Europa League, Conference League, King's Cup, Super Cup, and AFC Champions League Elite have no permitted bulk file. |
| TEST | Rollback probe committed 0 rows. No clubs were created from names. Rehearsal SQL growth 0. |
| Quality | Lint, typecheck, build, `db:verify`, and `db:check-generate` passed. Two consecutive full suites each passed 42 files and 282 tests. |
| Next | Frontend work can start from the current production data. A production club-competition import needs a new approval after identities and the 2025 Club World Cup count are resolved. |

**Phase 6.4D.2C.2 — Copa América historical import** — **Complete**. Production has 17,787 matches, 66 national teams, and the CONMEBOL Copa América 2021 and 2024 editions. The private dump was later restore-verified in Phase 6.4D.3A.

## Phase 6.4D.2C.2 summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64D2C2_API_OK`, `OWNER_PHASE64D2C2_IMPORT_OK`, backup dump and upload `YES`. Earlier tokens are rejected. |
| Source | `openfootball/copa-america` revision `902e4c51c282244ab924676b3bc471b4040de39a`. That revision's `LICENSE.md` is CC0 1.0. The World Cup and Euro licenses were not reused. |
| Requests | 3 discovery, 1 retrieval, 1 failed path probe for `LICENSE`, 0 retries, 0 quota blocks. 11 requests remain. The retained 2021 file was not downloaded again. |
| Datasets | 2021 checksum matches the retained file. 2024 SHA-256 `fe63e5ef5b0390cb15654c5020866d0747c751b9b98ffb477debcce0a3575cdc`, 5,703 bytes. |
| Scores | 2021: 28 regulation, 3 direct shootouts, 0 extra time. 2024: 32 regulation, 4 direct shootouts, and one extra-time final, Argentina 1–0 after 0–0. |
| Identity | Bolivia `BOL`, Paraguay `PAR`, Venezuela `VEN`, and Jamaica `JAM` are the four new production national teams and profiles. Country links stay null where no country row exists. Copa América has no owning country. |
| TEST | Rehearsal inserted 60 and replay inserted 0. Before the production run, live tests had consumed 507,904 TEST SQL bytes, leaving 2,637,824 of the 3,145,728 ceiling. After the post-import suite, TEST SQL is 23,724,032. |
| Production | Batch 1 inserted 28 fixtures for 2021, then batch 2 inserted 32 for 2024. Replay inserted 0. Primary SQL 58,490,880 → 58,662,912 (+172,032). Original UUID digests are unchanged. |
| Counts | 17,787 matches, 17,052 regulation scores, 735 still missing a regulation score, 404 clubs, 66 national teams and profiles, 18 competitions (17 active), 78 competition seasons, 16 core seasons, 1,480 participants, 44 extra-time rows, 36 shootouts, 951 players, 68 coaches, 78 tables. |
| Capacity | December 3 Console readings: Free plan, $0, 1 GB allowance, 100 compute hours, 10 branch allowance, 3 branches, 5.60 displayed CU-hours. Estimated remaining compute is 94.40 hours if those readings cover the current period. Project-wide billable storage and the billing period were not shown. Pre-import inventory 483,950,592. Projected 489,734,144. Stressed reserve 265,398,784. |
| Backup | `postgres/2026-12-03/phase64d2c2-copa-america-history.dump`, SHA-256 `cce3d3feecf914a1ddfe70673009ad582984a94b535b276584b2c3882014bc1a`, 8,187,307 bytes. Local and downloaded hashes match. `backupRecoverable` stays false. |
| Quality | The parallel run had 12 live Neon/R2 failures. The first serial run then timed out 2 live TEST tests and passed 277. The post-import suite passed all 279, plus lint, typecheck, build, `db:verify`, and `db:check-generate`. |
| Next | A later phase must restore this dump into an isolated database before it can be called recoverable. No further competition import is authorized here. |

## Phase 6.4D.2C.1-R summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64D2C1R_CLEANUP_OK`, `OWNER_PHASE64D2C1R_RESTORE_OK`, and `OWNER_PHASE64D2C1R_PARSER_OK`. Earlier tokens, including 6.4D.2C.1, are rejected. |
| Cleanup | Dropped only `football_hub_phase64a_historical_restore`, `football_hub_phase64c_restore`, `football_hub_phase64c_history_restore`, and `football_hub_phase64d1_uefa_restore` on `ep-tiny-waterfall-bin0r4v4`. Reclaimed 178,503,680 SQL bytes. No `FORCE` or `CASCADE`. No R2 deletion. |
| Capacity | Post-cleanup inventory 432,103,424 bytes. Projected 495,837,184. Stressed 743,755,776. Stressed reserve 256,244,224. Minimum reclamation after cleanup is 0. The earlier stressed overage is not the reclamation figure. |
| Restore | Empty `football_hub_phase64d2b_international_restore`, 51,265,536 SQL bytes. 78 tables, both migration hashes, 17,727 matches, 503 Champions League, 345 international, six checkpoints. `football_hub_phase64d1f_finalized_restore` remains. |
| Production | Counts and all five UUID digests match the preflight. Primary SQL stays 58,490,880. TEST SQL stays 23,076,864. |
| Parser | `4-3 pen. (3-3)` now stores regulation 3–3 and shootout 4–3, with extra time null. Retained Copa América 2021 normalizes to 28 fixtures and was not persisted. |
| Console | No fresh Neon Console reading. Plan, compute usage, compute limit, displayed storage, branch count, and both expirations are still required before a compute gate can pass. |
| Next | Phase 6.4D.2C.2 remains plan-only and needs a new token. |

## Phase 6.4D.2C.1 summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64D2C1_RESTORE_OK` and `OWNER_PHASE64D2C1_AUDIT_OK`. Earlier tokens are rejected. Neither approval authorizes cleanup. |
| Baseline | Production counts matched, including 17,727 matches, 16,992 regulation scores, 62 national teams and 58,490,880 SQL bytes. UUID digests were captured. |
| Capacity | Complete SQL inventory is 610,533,376 bytes. Projected bytes are 674,267,136. Stressed bytes are 1,011,400,704. Stressed reserve is −11,400,704. The 6.4D.2B implementation stressed only the growth ceilings and reported reserve 430,967,296. |
| Restore | Checksum of `phase64d2b-international-history.dump` matches. No new database was created. |
| Cleanup proposal | Four older restore databases remain, 178,503,680 SQL bytes, `execute=false`. Dropping them would leave a stressed reserve of 256,354,816 bytes. |
| Kickoffs | Production is 269 exact and 76 date-only. The earlier total of 281 exact counted only the 64 World Cup 2022 date-only rows. |
| Scores | Nine international fixtures still have no regulation score. Four existing Champions League rows have a shootout after an untied score. None were changed. |
| Next | A cleanup approval naming the exact databases is required before the restore can fit the corrected gate. Copa América remains plan-only. |

## Phase 6.4D.2B summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64D2B_API_OK`, `OWNER_PHASE64D2B_IMPORT_OK`, backup dump and upload `YES`. Earlier tokens were rejected. Cleanup was not authorized. |
| Source | OpenFootball `worldcup` revision `25260b1d629c74ade80b5724b0b7e21cd1104458` and `euro` revision `88d150a6c8db43925ea327b87e990f653c999b11`, both CC0-1.0. Five external requests. No quota reset. |
| Import | World Cup 2014, 2018 and 2022 are verified complete at 64 fixtures each. Euro 2016 and 2024 are verified partial. Euro 2020 keeps edition 2020 and is verified complete at 51 fixtures. Production matches 17,382 → 17,727. |
| Identity | 62 national teams and profiles. England, Scotland, Wales and Northern Ireland are separate. No United Kingdom team. No new countries. Club, player and coach UUIDs are unchanged. |
| Scores | 336 new regulation scores. 34 extra-time rows and 23 shootouts in the new matches. England–Slovakia and Spain–Germany 2024 are stored without a score because the source minute is after 90 and the line does not say extra time. |
| Storage | Primary SQL 57,425,920 → 58,490,880 bytes (+1,064,960). |
| Backup | `postgres/2026-12-03/phase64d2b-international-history.dump`, SHA-256 `ca3649a7978f445f2f488e1850f1073b29bb2ecca1782a95f34815f3e54903dc`, 8,156,464 bytes. It was not recoverable in this phase. Phase 6.4D.2C.1-R later verified the isolated restore. |

## Phase 6.4D.2A summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64D2A_API_OK` and `OWNER_PHASE64D2A_RESTORE_OK`. Earlier phase tokens are rejected. Neither approval writes production football data or authorizes cleanup. |
| Baseline | Production counts matched, including 17,382 matches, 16,656 verified regulation results, 404 clubs and 57,327,616 SQL bytes. Match and club UUID digests were captured before any later accounting writes. |
| Restore | `phase64d1f-uefa-finalized.dump` checksum matched and restored into empty `football_hub_phase64d1f_finalized_restore`. **backupRecoverable=true**. 78 tables, 114 foreign keys, 17,382 matches, 503 Champions League fixtures, four finalized club mappings, completed deferred-fixture checkpoint. SQL size 50,618,368 bytes. |
| Capacity | Preflight known SQL 502,538,240 bytes excluded the new restore database. Stressed reserve against 1 decimal GB was 154,958,336 bytes. Unstressed reserve against 1 binary GiB was 508,633,088 bytes. Owner compute readings remain the historical 3.65 CU-hours. |
| Provenance | Identical identity-mapping replay now skips a redundant `source_provenance` row. The four existing production rows were not edited. Match ingestion was not changed. |
| Sources | OpenFootball World Cup and European Championship files are CC0. Football-Data.org confirmed Euro 2024 as 51 fixtures, 51 results, 5 extra-time and 3 shootouts. World Cup 2022 on that API returned HTTP 403. Nations League and Copa América are not ready for the first import batch. |
| Next | Phase 6.4D.2B is planned and not executed. |

## Phase 6.4D.1-F summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64D1F_API_OK` / `OWNER_PHASE64D1F_IMPORT_OK` / `OWNER_PHASE64D1F_IDENTITY_OK`. Identity approval attached four missing Football-Data.org club mappings only. No merges, remaps, or new clubs. |
| Restore | `phase64d1-uefa-history.dump` verified into empty `football_hub_phase64d1_uefa_restore`. **backupRecoverable=true**. 17,331 matches, 452 Champions League matches, 9 extra-time and 6 shootout rows, 114 foreign keys. |
| Identity | Celtic FC `78100059-bfe6-472e-a07f-0752cc992c78` → FD 732. Royal Antwerp FC `6a6392cc-d594-49c9-99fe-51e91ebba6f2` → FD 1864. Girona FC `570c8e50-150a-43a4-a23c-1c60cabe2cb7` → FD 298. Club Brugge KV `f2a4239d-da67-45ba-a518-698429c9a756` → FD 851. Retained evidence was sufficient. HTTP 0. |
| Import | 51 previously deferred fixtures inserted. Replay left them unchanged. Champions League is 125 / 189 / 189 = 503. Production matches 17,382. Verified regulation scores 16,656. Participation 1,286. Clubs remain 404. |
| Checkpoints | Original three season checkpoints stay completed and now record that completion is not full source coverage. Finalization workload `phase64d1f_ucl_deferred_finalization` is completed with no remaining deferred ids. |
| Storage | 57,196,544 → 57,327,616 bytes (+131,072 bytes, under the 2 MiB ceiling). |
| HTTP | 0 new football or identity requests. Durable Football-Data.org ledger unchanged. |
| Backup | `postgres/2026-12-03/phase64d1f-uefa-finalized.dump` SHA `a0de1346fd9a866880121b864349fb60913f860e52fb2ed4de036ca14f258ee0`, 7,979,007 bytes. Restored in Phase 6.4D.2A into `football_hub_phase64d1f_finalized_restore`. **backupRecoverable=true**. |

## Phase 6.4D.1 summary

| Item | Result |
| --- | --- |
| Restore | `phase64c-brazil-saudi-history.dump` verified into `football_hub_phase64c_history_restore`. **backupRecoverable=true**. 16,879 matches, 114 foreign keys. |
| Baseline | Matched the 6.4C production counts, including 56,246,272 bytes. |
| Sources | Football-Data.org lists Champions League only. Europa League and Conference League are absent from that list. Champions League 2021 and 2022 returned HTTP 403. 2023/24, 2024/25 and 2025/26 main draws were cached. OpenFootball `2024-25/uefa.cl.json` is CC0 and was not selected beside the Football-Data.org file. |
| Import | 452 Champions League main-draw matches inserted (113 / 160 / 179). 51 fixtures deferred where Celtic, Royal Antwerp, Girona, or Club Brugge already exist without this Football-Data.org id. 17 new clubs and profiles. No Europa League or Conference League import. |
| Storage | 56,246,272 → 57,196,544 bytes (+0.91 MiB, under the 5 MiB resume ceiling). |
| HTTP | Unchanged: 7 retrievals, 2 failures, 33 of 40 remaining. This resume made 0 provider requests. |
| Backup | `postgres/2026-12-03/phase64d1-uefa-history.dump` SHA `b5dfaacfee2c2be752f63ed8bae075cbab5350befdc69effee8595f51e6d917b`. `backupRecoverable=false` until its own isolated restore. |

## Phase 6.4C summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64C_API_OK` / `OWNER_PHASE64C_IMPORT_OK` / backup YES. Kickoff repair, European result reconciliation, round backfill, coach correction, and stadium AF 1374 remain unauthorized. |
| Baseline | Matched 14,507 matches / 13,781 verified FT / 355 clubs / 51,011,584 bytes. No unexplained diff. |
| Restore | `phase64b-secondary-history.dump` SHA `38144d7a…` restored into empty `football_hub_phase64c_restore` (78 tables, 114 FKs, 14,507 matches). **backupRecoverable=true**. Partial `football_hub_phase64b_secondary_restore` was left in place and not dropped. |
| Import | 2,372 matches (Brazil 2022 via AF league 71; Brazil 2023–2025 via FD BSA; Saudi 2022/23–2024/25 via AF 307). +32 clubs/profiles, +3 core seasons, +7 competition seasons, +132 participation. |
| Counts | Matches 16,879; verified FT 16,153; fixtures without FT still 726; clubs 387; players 951; coaches 68. |
| Storage | 51,011,584 → 56,246,272 bytes (+4.99 MiB, under the 20 MiB ceiling). |
| HTTP | 0 discovery + 11 retrieval + 5 failed; remaining 29 of 40. Quota-blocked 0. |
| Backup | `postgres/2026-12-03/phase64c-brazil-saudi-history.dump` SHA `0d66f0ba85318aa21b0c3dfb391fa078551a90cf01bd6479ba8f89f37812622a`; restore-verified in Phase 6.4D.1 |

## Phase 6.4B summary

| Item | Result |
| --- | --- |
| Approvals | `OWNER_PHASE64B_API_OK` / `OWNER_PHASE64B_IMPORT_OK` / backup YES. Kickoff repair **deferred** (no dedicated token). |
| Restore | `phase64a-historical.dump` SHA `e5e98d70…` → `football_hub_phase64a_historical_restore`, 114 FKs, 8908 matches, **backupRecoverable=true** |
| Missing FT audit | **134** scheduled 2025–26 Big-5 fixtures; source payloads also lack FT (`source_coverage_no_ft`). No 0–0 conversion. |
| Kickoff | 380 PL 2024/25 exact-midnight candidates audited; not repaired |
| Datasets | 21 available / 9 gaps (BE, SCO, TR before 2024–25). HTTP 1 discovery + 21 retrieval; remaining **18** |
| Import | **5599** inserted, 0 unchanged/deferred/rejected. +73 clubs/profiles, +333 participation, competition_seasons 39→60 |
| Matches | 8908 → **14507**; FT 8774 → **13781** |
| Players/coaches | Unchanged 951 / 68 |
| Storage | 38,879,232 → 51,011,584 bytes (**+12.1 MiB** / 30 MiB cap) |
| Throughput | ~26.7 inserted matches/s; 609 SQL round trips; wall ~459 s |
| Backup | `postgres/2026-12-02/phase64b-secondary-history.dump` SHA `38144d7a082be6c67361282b219b45c23a52f217e042ccbd97e6058871c5b845`; restore-verified in Phase 6.4C |

## Next

- Phase **6.4D.2** remains plan only (`docs/ops/phase64d2-national-team-source-plan.json`). No national-team import. England, Scotland, Wales, and Northern Ireland stay separate associations.
- Isolated restore of `phase64d1f-uefa-finalized.dump` before treating it as recoverable. Do not create that restore database without a new capacity check.
- Still unauthorized: legacy kickoff-precision repair, European FT reconciliation (726 fixtures), European round backfill, coach appointment correction, and stadium AF 1374.
- TEST and restore branches show 13 days on the owner screenshot supplied for 6.4D.1-F. SQL cannot read expiration. Production does not expire. No branch expiration was changed.
