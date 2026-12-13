# Security

## Media retrieval

Branding downloads allow only `commons.wikimedia.org`, `upload.wikimedia.org`, and the official Commons thumbnail host `thumb.wikimedia.org` over HTTPS. Private addresses, credentialed URLs, and redirects to other hosts are rejected. Thumbnail bytes are accepted only when imageinfo returns that URL for the same Commons file. SVG files with scripts or external references are rejected. A Commons file is stored only after that file's own license, author, and license URL are recorded. A country flag is not stored as a national-team emblem. R2 keys and database URLs stay server-side.

## Secrets

- Store only in `.env` / `.env.local` / host env — never in Git
- `.env.example` placeholders only
- Validate env with Zod without printing secrets (`src/lib/env`)
- Admin/health endpoints return configuration **booleans and counts**, never raw keys
- R2 and database credentials are server-only
- `.gitignore` excludes `.env` and `.env.*` (allows `.env.example`)

## Authentication

- Supabase Auth via `@supabase/ssr` cookie sessions
- Next.js 16 `src/proxy.ts` refreshes sessions (`getClaims`) and guards `/admin`, `/profile`, `/favorites`, `/settings`
- Validate `getUser()` / `requireAuthSession()` on the server before Neon `app.*` access
- Neon profile helpers enforce ownership by session user id (`src/lib/auth/profiles.ts`)
- Never assume Supabase RLS applies to Neon
- `/admin` and `/admin/*` require a server-verified Supabase user whose id is listed in `system.infrastructure_meta` key `auth.admin_supabase_user_ids`
- The list is `{"ids":["<supabase-user-uuid>"]}`. Email, browser state, and profile settings cannot grant access
- No registration path adds an administrator. The owner inserts that row manually and does not share the SQL with a client

## Owner bootstrap

No administrator is created by the application. To grant one account, copy that user's UUID from the Supabase Authentication dashboard and run this statement on the intended database only:

```sql
insert into system.infrastructure_meta (key, value_json)
values ('auth.admin_supabase_user_ids', '{"ids":["<supabase-user-uuid>"]}'::jsonb)
on conflict (key) do update
set value_json = excluded.value_json, updated_at = now();
```

Do not run that statement against production until the owner chooses the account. A missing row denies every signed-in user. Job, schedule, coverage, media, and quality pages, their status route, and their mutation actions each call that check again. The mutation action refuses production execution. User, backup, log, infrastructure, and settings pages call the same administrator check. `scripts/admin-bootstrap.ts` is a dry-run unless `--approve` is present. A TEST write also requires a verified Supabase user and a database host that differs from production. It appends that user to `auth.admin_supabase_user_ids` and keeps every existing id. A production write also requires `--confirm=GRANT-PRODUCTION-ADMIN`. On 2026-12-12 the production command was run after migration verification. It added the verified user once, and a repeat reported `added: false` with count 1. A later grant or revoke writes `system.admin_audit` in the same transaction only when the id list changes. The completed production grant was not backfilled. `scripts/admin-revoke.ts` removes one TEST id only after Supabase returns 404 for it, the hosts differ, and `--approve` is present. It locks the row and keeps every other id. On 2026-12-12 it removed `92fac6f9-eb5e-42a3-8149-3af44b3f975d` and left `ca52cee5-4934-4e7a-b25a-50aaefb4742c`. Production has that one administrator. Job reports redact fields whose names look like secrets. An existing administrator list is not replaced by these pages.

## Infrastructure health endpoint

`GET /api/health/infrastructure`

- Default: cheap config booleans only (no Neon/R2 live probes)
- Deep probes (`?deep=1`) require `Authorization: Bearer <SYNC_WORKER_SECRET>`
- Unauthorized deep probes return **401**

## Uploads / R2

- MIME allow-list and max size enforcement
- Safe object key rules
- Private buckets (`history`, `backups`) remain private; signed URLs only
- Do not expose R2 secret keys to browser bundles

## Application data ownership (Phase 3)

- Favorites/Dream XI repositories require `supabaseUserId` and resolve `app.user_profiles` server-side
- Clients must not supply trusted owner IDs without session verification
- `system.api_credential_refs` stores env var **names** only — never plaintext API keys
- Credential env discovery (`credential-env.ts`) fingerprints secrets for duplicate detection without logging values

## Ingestion (Phase 5 / 5.2)

- Do not log raw provider payloads or credential material in import errors (`import_errors.payload` must stay redacted/summary-only in production paths)
- Synthetic integration uses `synth:` external IDs on TEST branch only (`npm run db:phase5-integration`)
- Test-branch gate refuses to run when TEST endpoints equal production (`assertIsolatedTestBranchGate`)
- Phase 4 HTTP executor: host allowlists, `redirect: "error"`, secret redaction in errors, no browser-triggered provider proxy
- Process cache/usage snapshots must never include secrets or fingerprints
- Phase 4.1 live smoke: secrets never printed; only env var names reported; fingerprints omitted; budgets enforced in harness
- Credential counts are dynamic (`*_KEY_N`); never hardcode key limits in application code
- Backup scripts never print connection strings or passwords; R2 backup uploads stay on private `football-hub-backups`. The 2026-12-12 post-migration object is `postgres/2026-12-12/phase16a3-post-migration.dump`. Its checksum matched the download. Local PostgreSQL 18.4 restored it without errors into `football_hub_postmigration_20261212`. Image bytes are not in the dump.
- Import preflight backup waiver requires explicit token match — never silent

## Compliance

Respect provider ToS and media licenses. No paid infrastructure without owner approval.
