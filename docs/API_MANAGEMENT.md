# API management engine (Phase 4)

## Goals

Centralized, server-only multi-provider request engine with dynamic credentials, shared quota groups, atomic reservation, retries, circuit breakers, caching, and deduplication.

Credential count remains **dynamic** — env updates only; no hardcoded max keys; no DB migration to add keys.

## Architecture

```mermaid
flowchart LR
  adapters[Provider adapters]
  engine[ApiEngine]
  select[Credential selector]
  reserve[Quota reservation]
  http[HTTP executor]
  cache[Process cache]
  usage[Usage tracker]
  db[(system.* tables)]

  adapters --> engine
  engine --> cache
  engine --> select --> reserve --> http
  reserve --> db
  select --> db
  engine --> usage
```

## Request lifecycle

1. Validate provider + operation + capability  
2. Normalize params → canonical request identity  
3. Response cache lookup  
4. Single-flight dedupe  
5. Circuit-breaker check  
6. Credential selection (if required)  
7. Atomic quota reservation (daily + minute)  
8. Allowlisted HTTP execute  
9. Response / provider-error validation  
10. Confirm usage + health update  
11. Cache store + typed result with source metadata  

```mermaid
flowchart TD
  start[Validate] --> id[Identity]
  id --> cacheHit{Cache hit?}
  cacheHit -->|yes| done[Typed result]
  cacheHit -->|no| dedupe[Dedupe]
  dedupe --> breaker[Circuit breaker]
  breaker --> cred[Select credential]
  cred --> quota[Reserve quota]
  quota --> exec[Execute HTTP]
  exec --> validate[Validate]
  validate --> done
```

## Modules

| Area | Path |
| --- | --- |
| Engine | `src/lib/api-management/` |
| Credential discovery | `credential-env.ts` (**preserved**) |
| Runtime provider config | `provider-registry.ts` |
| Adapters | `src/lib/providers/<name>/operations.ts` |

## Credential registration workflow

1. Set `API_FOOTBALL_KEY_NN` / `FOOTBALL_DATA_KEY_NN` (sparse OK)  
2. `syncCredentialsFromEnv(store, env)` → shared-default quota group + refs  
3. Activate/deactivate via `is_enabled`  
4. Secrets stay in env; DB stores `secret_env_var` only  
5. Fingerprints never leave discovery internals  

Adding keys to a **shared** group does **not** increase allowance.

## Durable store (`createSqlStore`)

Production and isolated integration scripts must use `createSqlStore(postgresClient)` (`src/lib/api-management/sql-store.ts`) against `system.*` tables. `createMemoryStore()` is **Vitest-only**; `createIngestionEngine({ mode: "production", store: memory })` fails closed.

Phase 5.1/5.2: `tryReserveDailyAndMinute` performs daily + minute reservation in one transaction with `pg_advisory_xact_lock`. Minute exhaustion rolls back the daily bump. `reserveQuota` prefers this method when present. Duplicate `requestKey` locks still block a second HTTP authorization.

**Primary schema sufficiency:** non-unique `rate_limit_windows_group_start_idx` is sufficient while production exclusively uses SqlStore advisory transactions. UNIQUE on `(quota_group_id, window_start, window_seconds)` is **recommended defense-in-depth**, not mandatory for 6.1 — see `drizzle/proposals/0002_rate_limit_windows_unique.md` (standings/transfers kept separate). Integrity rehearsal: `npm run db:phase52-quota-integrity` (TEST; does not require TEST-only UNIQUE).

## Quota reservation lifecycle

- Idempotent lock: `quota:reserve:{requestKey}` in `distributed_locks` (memory store in unit tests)  
- Atomic daily bump on `api_usage_daily.reserved_count` with limit check  
- Minute window bump on `rate_limit_windows`  
- Confirm: `confirmed_count++` after successful HTTP  
- **No blind refund** on timeout / uncertain network failure  
- Retries consume applicable limits again  

Conservative defaults (unverified): API-Football shared 100/day + 10/min; Football-Data shared **10/day** + 10/min. Documented as planning defaults — not claimed official free-tier figures.

**Phase 6.3C.1–C.2 quota:** Football-Data.org free-tier documentation in this repo cites ~**10 requests/minute**. SqlStore `daily_limit` is an **application safety budget**, not a proven provider daily ceiling. Minute and daily counters are separate (`rate_limit_windows` vs `api_usage_daily`). Do not treat 10/min as 10/day. Phase 6.3C.2 raised production/code `daily_limit` **10 → 100** under `OWNER_PHASE63C1_QUOTA_CONFIG_OK` while retaining `minute_limit=10` and **without** resetting usage counters or rotating keys. The 100/day figure is not a provider entitlement.

## Rate limits / retries / breakers

- Honor `Retry-After`  
- Exponential backoff + jitter (`retry-policy.ts`)  
- Circuit: closed → open → half-open; provider-scoped; validation 4xx does not trip breaker  

## Cache and dedupe guarantees

| Mechanism | Guarantee |
| --- | --- |
| Process LRU cache | Per-instance only — **not** distributed |
| Local single-flight | Per-instance in-flight sharing |
| Distributed lock dedupe | Best-effort cross-worker coordination via `distributed_locks` |

## Jobs / priority

- `sync_jobs` create / claim (`FOR UPDATE SKIP LOCKED` in integration) / complete / fail  
- Priority classes for scheduling foundations  
- **No** continuous polling or workers started in Phase 4  

## Security

- Server-only; host allowlists; `redirect: "error"`  
- No arbitrary user URL proxy  
- Secrets redacted from errors  
- Public health remains cheap; no fingerprints  

## Implemented vs later

| Item | Status |
| --- | --- |
| Engine + adapters (mocked) | Phase 4 **done** |
| Live provider smoke (Phase 4.1) | **Done** within authorized budgets |
| Canonical normalize / persist | Phase 5 **done** (library) |
| SqlStore integration gates | `npm run db:phase5-integration` (TEST branch) |
| Background workers | Phase 6+ |

## Phase 4.1 live smoke (2026-12-01)

Authorized budgets (retries disabled): AF≤5, FD≤5, Wikidata≤2, Commons≤2, OpenFootball≤2, StatsBomb≤2 (max 18).

| Provider | Live result | Requests used | Notes |
| --- | --- | --- | --- |
| API-Football | status + leagues OK; fixtures by **date** OK; season `last`/`next` returned `errors.plan` | 5 | Free plan ~100/day / 10/min observed via headers (`remaining` 98/9). Historical season filters may be plan-restricted. |
| Football-Data.org | competitions + PL + standings OK | 3 | Free-tier competition list observed (13). |
| Wikidata | SPARQL Q18656 OK | 2 | Label `Manchester United F.C.`; User-Agent set. |
| Wikimedia Commons | FIFA flag metadata OK | 2 | mime/size/license observed; first crest title returned empty imageinfo. |
| OpenFootball | `2024-25/en.1.json` OK | 2 | CC0; 380 matches; GitHub `text/plain` JSON parsing fixed. |
| StatsBomb | `competitions.json` OK | 2 | 80 rows; attribute StatsBomb. |

Credential coverage: only `API_FOOTBALL_KEY_01` and `FOOTBALL_DATA_KEY_01` live-tested. Keys `_02`/`_03` remain **unverified** (not assumed healthy). Shared quota group model unchanged — do not assume independent allowances.

### Persistent vs process-local state

| Concern | Persistence |
| --- | --- |
| Daily/minute counters | Authoritative when using DB-backed store (`api_usage_daily`, `rate_limit_windows`) |
| Reservation/cooldown/circuit | Locks / process memory — process-local unless using DB `distributed_locks` |
| Usage tracker aggregates | Process-local |
| Credential health after smoke | Not written to primary; live smoke used memory store |

No primary migration. Optional deferred columns: `cooldown_until`, durable reservation ledger.

## Optional deferred schema

Dedicated `cooldown_until` / reservation ledger columns would improve observability. Phase 4 uses locks + existing counters — **no primary migration**.

## Phase 15B administration

`/admin/providers` reads configured env-slot names, stored credential references, capability rows, and today's quota counters. A null daily limit is unknown remaining quota, not zero. Keys that share a quota group do not add allowance. Reconciliation is read-only: it does not insert, delete, or reset credential or usage rows. The page does not call a provider. Secret values and authorization headers are not rendered. On 2026-12-12 a live check used 11 of the approved 30 requests. API-Football headers showed 100 requests per day and 10 per minute. Football-Data.org returned `x-requests-available-minute` only. The stored daily figure of 100 for Football-Data.org remains an internal safety budget. Extra keys were not called.
