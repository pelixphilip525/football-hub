# Football Hub

Professional football information platform: live scores, encyclopedia, historical database, and statistical analytics.

> **Status:** Phase 2 — infrastructure foundation ready; add `.env.local` to run live connectivity checks.

## Stack

- **App:** Next.js (App Router), TypeScript, React, Tailwind CSS
- **Data:** PostgreSQL (Neon), Drizzle ORM (planned), Supabase Auth (planned)
- **Storage:** Cloudflare R2
- **Providers:** API-Football, Football-Data.org, Wikidata, and other authorized sources

## Quick start

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Local development server |
| `npm run build` | Production build |
| `npm run start` | Start production server |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript `--noEmit` |
| `npm test` | Vitest unit/integration tests |
| `npm run infra:check` | Live Neon/Supabase/R2 probes (no secrets printed) |
| `npm run db:generate` | Generate Drizzle migrations |
| `npm run db:migrate` | Apply migrations (direct DB URL) |

## Documentation

All architecture and process docs are under [`docs/`](./docs/). Start with:

1. [`docs/PROJECT.md`](./docs/PROJECT.md)
2. [`docs/ROADMAP.md`](./docs/ROADMAP.md)
3. [`docs/PROGRESS.md`](./docs/PROGRESS.md)

Agent instructions: [`AGENTS.md`](./AGENTS.md)

## Security

- Copy `.env.example` → `.env.local` and fill secrets locally.
- Never commit `.env.local` or real credentials.
- Administration and sync endpoints must remain server-side only.

## License

Private project — all rights reserved unless otherwise stated.
