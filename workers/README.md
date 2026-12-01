# Synchronization workers

Independently executable workers for high-frequency and bulk ingestion.

- Continuous live sync cannot rely solely on Vercel Cron or GitHub Actions for 15-second intervals.
- Workers will use `SYNC_WORKER_SECRET` and the API management engine (Phase 4–5).
- Keep workers runnable via `npm run worker:*` scripts without starting the Next.js UI.

No worker implementation in Phase 1.
