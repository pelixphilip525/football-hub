# Football Hub — Agent Guide

Persistent instructions for AI coding agents working on this repository.

## Mission

Build **Football Hub**, a professional football information platform, incrementally. Prefer correctness, security, and maintainability over speed.

## Before any change

1. Inspect existing code, docs, and configuration.
2. Reuse existing modules, components, and services.
3. Implement **only** the requested development phase.
4. Do not mark unimplemented work as complete.
5. Do not fabricate football data or invent provider coverage.
6. Do not expose or commit secrets.
7. Do not provision paid infrastructure without approval.
8. Update `docs/PROGRESS.md` and relevant docs when status changes.

## Source of truth

| Topic | Document |
| --- | --- |
| Overview | `docs/PROJECT.md` |
| Requirements | `docs/REQUIREMENTS.md` |
| Architecture | `docs/ARCHITECTURE.md` |
| UI | `docs/UI_DESIGN.md` |
| Sitemap | `docs/SITEMAP.md` |
| Database | `docs/DATABASE.md` |
| Providers | `docs/DATA_PROVIDERS.md` |
| API credentials | `docs/API_MANAGEMENT.md` |
| Ingestion | `docs/DATA_INGESTION.md` |
| Quality | `docs/DATA_QUALITY.md` |
| Storage | `docs/STORAGE.md` |
| Security | `docs/SECURITY.md` |
| Performance | `docs/PERFORMANCE.md` |
| Testing | `docs/TESTING.md` |
| Deployment | `docs/DEPLOYMENT.md` |
| Roadmap | `docs/ROADMAP.md` |
| Progress | `docs/PROGRESS.md` |
| Decisions | `docs/DECISIONS.md` |

Cursor rules live in `.cursor/rules/`.

## Stack (intended)

Next.js App Router, TypeScript strict, Tailwind, shadcn/ui, PostgreSQL/Neon, Drizzle ORM, Supabase Auth, Cloudflare R2, Zod, Vitest, Playwright.

## Phases

See `docs/ROADMAP.md`. Current focus is tracked in `docs/PROGRESS.md`.

## Hard restrictions

- No browser exposure of API keys, DB URLs, or R2 secrets.
- No per-visitor calls to external football APIs.
- No destructive migrations or bulk imports unless the phase explicitly requires them.
- No duplicate entity creation across providers — canonical IDs only.
- History/backup R2 buckets remain private.

## Token use

Follow `.cursor/rules/token-optimization.mdc` on every task. Do not run terminal commands unless the owner explicitly authorizes that execution. Give exact PowerShell commands and wait for the output when a result is required.

## After substantive changes

The owner runs `lint`, `typecheck`, and tests. Report blockers and assumptions honestly.
