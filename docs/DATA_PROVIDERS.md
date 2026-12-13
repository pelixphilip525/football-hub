# Data providers

## Adapter rule

Provider payloads must be fetched through the Phase 4 API engine and normalized into Football Hub domain models before UI use. Provider SDKs never run in the browser.

## Runtime registry

Executable config: `src/lib/api-management/provider-registry.ts`  
Static documentation meta: `src/lib/providers/registry.ts`  
Typed clients: `src/lib/providers/<provider>/operations.ts`

| Code | Kind | Auth | Phase 4 notes |
| --- | --- | --- | --- |
| `api_football` | Authenticated REST | API key header | Mocked ops; live plan coverage unverified |
| `football_data` | Authenticated REST | API key header | Mocked ops; free-tier restrictions documented |
| `wikidata` | SPARQL | None | Bounded LIMIT queries + User-Agent |
| `wikimedia_commons` | Public REST | None | Metadata only — no R2 upload |
| `openfootball` | Static dataset | None | Phase 6.1 used `2024-25/en.1.json` (380 PL fixtures, CC0) |
| `statsbomb` | Static dataset | None | Open competitions only |
| `rss` / `manual` | — | — | Meta only (not Phase 4 adapters) |

## Capability matrix (summary)

Statuses: supported / unsupported / restricted / unknown / temporarily_unavailable.

- Live scores: restricted or unsupported on most free contexts  
- StatsBomb events/lineups: supported for open data only  
- Wikidata: enrichment, not live  
- Do not invent coverage; prefer `unknown` / `restricted` when unverified  
- **Phase 6.3A:** AF free-plan `/teams` observed limited to seasons **2022–2024**; player/coach/squad ops classified in `src/lib/ingestion/provider-capabilities.ts` (no new live probes in 6.3A)  
- **Phase 6.3B:** AF `/players/squads` and `/coachs` **permitted** for probed EU clubs (Arsenal team 42+) and Al-Nassr 2939; squads omit DOB/nationality. Football-Data.org `/teams/{id}` preferred but **daily SqlStore quota exhausted** (10/10 shared group) during 6.3B — fell back to AF without credential rotation. Name-verified AF club external IDs written for the seven imported clubs.
- **Phase 6.3C.1–C.2:** FD 10/10 exhaustion root-caused as **internal** `defaultDailyLimit=10` (not verified provider daily). In-repo FD free-tier signal remains ~10/**min**. Under `OWNER_PHASE63C1_QUOTA_CONFIG_OK`, internal daily safety budget raised to **100** (minute limit 10 retained; counters preserved). AF free `/players?team&season` observed as ~20 players with `paging.total=1` — incomplete vs full squads.  
- **Phase 6.3C.4C:** AF 2025 still restricted; AF daily quota blocked Newcastle/Sevilla `/players` after Tottenham. Retained FD squads supplied DOB/nationality without extra HTTP. Historical match sources: `docs/ops/phase64-historical-source-plan.json`.
- **Phase 6.4B:** Pinned-tree discovery of `nl.1`/`pt.1`/`at.1`/`be.1`/`sco.1`/`tr.1` at the same CC0 revision. 21 files retrieved; BE/SCO/TR absent before 2024–25 (recorded gaps, not retried). 1+21 HTTP; remaining 18 of 40. No FD/AF historical match HTTP.
- **Phase 6.4D.1-R:** The three cached Football-Data.org Champions League main draws (2023, 2024, 2025) were imported with attribution and no new requests. Europa League and Conference League were not on that free list. OpenFootball `2024-25/uefa.cl.json` stayed excluded. Request ledger remains 7 retrievals, 2 failures, 33 remaining of 40.
- **Phase 6.4D.1-F:** No new Football-Data.org requests. Celtic (732), Royal Antwerp (1864), Girona (298), and Club Brugge (851) were attached from retained evidence, and the 51 deferred main-draw fixtures were stored. The durable request ledger is unchanged. 


See `provider-capabilities.ts` for the full matrix.

## Fallback

Capability-aware ordering via `listFallbackProviders` / `canFallbackTo`.  
Refuses blind substitution of incompatible player/team statistics definitions.  
Every success returns `source` metadata (provider, operation, credential env var name).

## Source priority (ingestion)

Field-level merge precedence: `src/lib/ingestion/source-priority.ts` (lower rank = higher trust). Ingestion uses the same ordering when reconciling multi-provider canonical records — not the raw fallback chain used for live HTTP.

## Attribution

Public attribution must credit providers and media licenses. Respect each provider’s usage and publication terms.

## Documented vs observed (Phase 4.1)

| Provider | Documented | Observed in smoke |
| --- | --- | --- |
| API-Football | `v3.football.api-sports.io`, `x-apisports-key`, free 100/day + 10/min, seasons limited on free | Auth OK; headers matched 100/10; `/status`, `/leagues`, `/fixtures?date=` OK; `/fixtures` with season `last`/`next` returned plan error |
| Football-Data.org | `api.football-data.org/v4`, `X-Auth-Token`, free ~12 competitions, 10/min, delayed scores | Auth OK; 13 competitions listed; PL metadata + standings OK |
| Wikidata | `query.wikidata.org/sparql`, User-Agent required | Bounded SPARQL OK for Q18656 |
| Wikimedia Commons | MediaWiki API + etiquette/User-Agent | Metadata for `File:Flag_of_FIFA.svg` OK (Public domain); wrong titles may yield empty imageinfo |
| OpenFootball | GitHub raw JSON, CC0 | Season file OK (name + matches) |
| StatsBomb | GitHub open-data JSON, attribution required | `competitions.json` OK (80 rows) |

## Phase 6.2 coverage notes (cached evidence only)

| Competition | Provider evidence | Status |
| --- | --- | --- |
| Saudi Pro League (AF 307) | League+seasons cached; teams payload **missing** after logged request | Clubs not imported — probe on approval |
| Primeira Liga (`PPL`) | Present in cached FD competitions (`TIER_ONE`) | Confirmed available for planned import |
| Eredivisie (`DED`) | Present in cached FD competitions (`TIER_ONE`) | Confirmed available for planned import |
| Süper Lig / Scottish Premiership / Belgian Pro League / Austrian Bundesliga | Absent from cached FD free list (13 competitions) | **Unverified** until authorized live check |

Do not claim free-plan coverage for unverified leagues. Do not bypass AF free-plan errors.

## Phase 16A.3 live check

On 2026-12-12 the approved check used 11 requests: 5 Football-Data.org, 6 API-Football, including 1 contingency. No raw response was stored and no football row was imported. The free-plan list contained BSA, ELC, PL, CL, EC, FL1, BL1, SA, DED, PPL, CLI, PD, and WC. Premier League and Primeira Liga fixtures and standings were live-verified for 2026-12-06 through 2026-12-12. API-Football identified the account as Free, with headers showing 100 requests per day and 10 per minute. Season 2025 was rejected for leagues 39 and 307. The Saudi 2024 standings call returned one table. The `next` fixture parameter was rejected. Events, lineups, squads, and transfers were not requested.

## Phase 16A.3 permission check

Checked on 2026-12-12 without a live football request. Football-Data.org free tier documents 12 competitions, delayed fixtures and tables, and 10 calls per minute. Lineups, squads, events, and live scores are paid. API-Football documents 100 requests per day for one account; extra keys do not add quota, and direct resale is forbidden. OpenFootball `football.json` is CC0. Wikidata data is CC0, while Commons files are per-file. StatsBomb Open Data requires attribution and is not a current top-flight feed. A missing cell in `docs/ops/phase16a3-coverage-matrix.json` is untested. Unverified permissions do not authorize collection.

## Phase boundary

- Phase 4 / 4.1: typed adapters + mocked tests + limited live smoke  
- Phase 5: canonical normalization, entity matching, persistence  
- Phase 6.1–6.1.1: controlled primary import + club profile repair  
- Phase 6.2: coverage completion planning — live APIs/writes require **new** owner authorization  

