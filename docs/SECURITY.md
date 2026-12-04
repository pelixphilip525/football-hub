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
- Backup scripts never print connection strings or passwords; R2 backup uploads stay on private `football-hub-backups`
- Import preflight backup waiver requires explicit token match — never silent

## Compliance

Respect provider ToS and media licenses. No paid infrastructure without owner approval.
