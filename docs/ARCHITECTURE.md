# Architecture

## Style

**Modular monolith** (Next.js) with separately executable **ingestion workers**.

```
┌─────────────────────────────────────────────┐
│                 Next.js App                  │
│  App Router · Server Components · Route API  │
├──────────────┬──────────────┬───────────────┤
│ UI modules   │ Domain svcs  │ Admin / Auth  │
├──────────────┴──────────────┴───────────────┤
│ lib: db · auth · storage · env · cache       │
├─────────────────────────────────────────────┤
│ providers + api-management + ingestion       │
└───────────┬───────────────────┬─────────────┘
            │                   │
     PostgreSQL (Neon)    Cloudflare R2
            │
     Supabase Auth (users)
```

## Infrastructure (Phase 2)

| Concern | Service |
| --- | --- |
| Football / app data | Neon PostgreSQL + Drizzle ORM |
| Authentication | Supabase Auth (`@supabase/ssr` cookie sessions) |
| Media / archives | Cloudflare R2 (S3-compatible) |
| Live/stats providers | API-Football, Football-Data.org (adapters later) |

Supabase owns authentication. Neon owns Football Hub application data. **Supabase RLS does not protect Neon tables** — validate identity on the server before reading/writing private user-linked Neon rows.

Owner-verified Neon project `football-hub` (Free, Singapore, PG 18): 1 GB storage, 100 compute hours, 10 branches. Production branch never expires. Child branches `phase3-migration-test` and `phase53-restore-verify` expire ~13–14 days from 2026-12-02 Console screenshots — do not auto-extend or delete; keep private R2 dumps independently. Do not create additional branches for 6.4A.

## Layering

1. **Presentation** — `src/app`, `src/components`, feature modules
2. **Application services** — server-only domain APIs (no provider SDKs in UI)
3. **Auth** — `src/lib/auth` (browser/server clients, session helpers, middleware)
4. **Ingestion / sync** — `src/lib/ingestion`, `workers/`
5. **Providers** — adapters normalizing external APIs
6. **Persistence** — Drizzle + Neon pooled HTTP client; direct URL for migrations
7. **Object storage** — R2 upload/retrieve/delete + signed private URLs

## Folder map

```
src/
  app/                 # routes + /api/health/infrastructure
  proxy.ts             # Next.js 16 proxy: Supabase session refresh + protected paths
  lib/
    auth/              # Supabase clients, session, services, Neon profiles
    db/                # Drizzle client, schemas, health, routing
    storage/           # R2 client + object services
    env/               # Zod env validation
  ...
drizzle/               # SQL migrations
tests/                 # Vitest
scripts/infra-check.ts # Live infrastructure probe (no secret printing)
```

## Database topology

**One Neon project** with logical PostgreSQL schemas:

`core` · `matches` · `statistics` · `history` · `ingestion` · `system` · `app`

Phase 3 (complete) applied the full football relational model + repositories under `src/lib/db/` on primary Neon. Phase 4 adds the server-only API management engine under `src/lib/api-management/` with provider adapters in `src/lib/providers/`. Phase 5 adds **`src/lib/ingestion/`** — normalization, resolution, merge policy, conditional upsert helpers, checkpoints, and storage guard — invoked from server code/scripts; **no worker processes yet**. Optional `DATABASE_*_URL` role overrides remain for a future physical split. Do not create additional Neon projects without approval.

Connections:

- `DATABASE_URL` — pooled, app runtime
- `DATABASE_DIRECT_URL` — direct/unpooled, migrations (`drizzle-kit`)

Domain reads/writes go through repositories — never provider SDKs from UI.

Match listing and other high-volume reads filter/sort/paginate in SQL. Bigint identities use JS `bigint` with explicit JSON serialization helpers.

Storage pressure is gated by configurable `NEON_STORAGE_BUDGET_BYTES` thresholds (informational → stop nonessential ingest). No automatic deletion; single Neon project remains.

## Identity

Every football entity has one **canonical ID**. External IDs live in provider mapping tables with uniqueness + FK to `entity_registry`. Conflicting maps require review (`data_conflicts` / merges) — no silent remaps. Cross-schema FKs stay inside the same Neon database.

A national team is a `core.teams` row with `team_kind = national` and its own canonical UUID. Its profile stores the FIFA code and association name. `country_id` may be null. England, Scotland, Wales and Northern Ireland are separate associations. A club UUID is never reused for a national team, and a historical association is not automatically replaced by a successor.

A continental competition such as Copa América uses a null owning country. Hosting an edition does not make the host the competition country. The confederation link is used when that confederation already exists. Match `stage_id` stays null when the bulk writer has no stage column; the source round name is stored instead.

## Data flow (read path)

Visitor → Server Component / Route Handler → domain service → PostgreSQL / cache snapshot → UI.

Never: Visitor → external football API.

## Collection execution contract

An administrator preview becomes a validated plan, then a row in the existing `system.sync_jobs` queue. A future worker, started from the CLI or a cloud host, uses the existing API engine and ingestion engine, writes to Neon and R2, and stores a job report. Phase 15B does not deploy that worker or enable a scheduler. Normal scheduled operation must not depend on Cursor.

## Out of scope until later phases

Microservices, Cloudflare D1 (optional later), bulk imports, continuous provider polling workers (Phase 5+).
