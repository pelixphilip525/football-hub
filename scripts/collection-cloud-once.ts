import { createSqlStore } from "../src/lib/api-management";
import { evaluateApiStorageGate } from "../src/lib/api-management/storage-gate";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { liveDeps, loadEligible, readCollectGates } from "./media-live";
import { collectOneMappedFixtureEvents } from "../src/lib/workers/bounded-events";
import { collectOneDurableMedia } from "../src/lib/workers/bounded-media";
import { collectOneCatalog } from "../src/lib/workers/catalog-collect";
import { ACTIVE_MATCH_DETAIL_CAP, PROPOSED_DAILY_BUDGETS, catalogDailyCap, recurringGate } from "../src/lib/workers/collection-policy";
import { runCollectorPasses } from "../src/lib/workers/run-due";

loadLocalEnv();

async function main() {
  if (process.env.OWNER_COLLECTION_WORKER_APPROVAL !== "OWNER_COLLECTION_WORKER_OK") {
    console.log(JSON.stringify({ ok: false, providerRequests: 0, reason: "OWNER_COLLECTION_WORKER_APPROVAL=OWNER_COLLECTION_WORKER_OK is required" }));
    process.exit(2);
  }
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) process.exit(2);
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") process.exit(2);
    if (process.env.OWNER_SCHEDULER_PAUSE === "PAUSE") {
      console.log(JSON.stringify({ ok: true, providerRequests: 0, reason: "paused" }));
      return;
    }
    const [size] = await primary.sql<{ bytes: string }[]>`select pg_database_size(current_database())::text as bytes`;
    const storage = evaluateApiStorageGate(Number(size?.bytes ?? 0));
    const gate = recurringGate({
      budgetToken: process.env.OWNER_COLLECTION_BUDGET_APPROVAL,
      syncToken: process.env.OWNER_FOOTBALL_SYNC_PRODUCTION_APPROVAL,
      paused: false,
      storageAllows: storage.allowNonessentialIngestion,
      footballDataKey: Boolean(process.env.FOOTBALL_DATA_KEY_01?.trim()),
    });
    if (!storage.allowNonessentialIngestion) {
      console.log(JSON.stringify({ ok: true, providerRequests: 0, reason: "storage_restricted", blockers: gate.blockers }));
      return;
    }
    const [enabledSchedules] = await primary.sql<{ n: number }[]>`select count(*)::int as n from system.collection_schedules where enabled = true`;
    if ((enabledSchedules?.n ?? 0) === 0) {
      console.log(JSON.stringify({ ok: true, providerRequests: 0, reason: "paused" }));
      return;
    }
    const store = createSqlStore(primary.sql);
    const locked = await store.tryAcquireLock("collection:cloud", "github-actions", Date.now() + 14 * 60 * 1000, Date.now());
    if (!locked) {
      console.log(JSON.stringify({ ok: true, providerRequests: 0, reason: "worker_already_running" }));
      return;
    }
    try {
    const budget = gate.approved ? PROPOSED_DAILY_BUDGETS.apiFootball.sharedMaximum : ACTIVE_MATCH_DETAIL_CAP;
    const eventsBudget = gate.approved ? PROPOSED_DAILY_BUDGETS.apiFootball.matchDetails : ACTIVE_MATCH_DETAIL_CAP;
    const deadlineMs = Date.now() + 12 * 60 * 1000;
    let mediaItems: Awaited<ReturnType<typeof loadEligible>> | null = null;
    const jobs = await runCollectorPasses({
      budget,
      deadlineMs,
      confirmed: async () => {
        const today = new Date().toISOString().slice(0, 10);
        const [row] = await primary.sql<{ n: number }[]>`
          select coalesce(sum(u.confirmed_count), 0)::int as n
          from system.api_usage_daily u
          join system.api_quota_groups g on g.id = u.quota_group_id
          where g.provider_code = 'api_football' and u.usage_date = ${today}`;
        return Number(row?.n ?? 0);
      },
      events: (remaining) => collectOneMappedFixtureEvents(primary.sql, store, { details: true, budget: eventsBudget, runCap: remaining }),
      catalog: (remaining, category) => collectOneCatalog(primary.sql, store, { budgetRemaining: remaining, category, categoryCap: catalogDailyCap(category, gate.approved) }),
      media: async () => {
        if (process.env.OWNER_MEDIA_COLLECT_APPROVAL !== "OWNER_MEDIA_COLLECT_OK" || !process.env.R2_ACCOUNT_ID?.trim() || !process.env.R2_ACCESS_KEY_ID?.trim()) {
          return { providerRequests: 0, imported: false as const, reason: "media_not_configured" as const };
        }
        const gates = await readCollectGates();
        mediaItems ??= await loadEligible(primary.sql, ["players", "coaches", "clubs", "national-teams", "competitions", "stadiums"]);
        return collectOneDurableMedia({ sql: primary.sql, store, items: mediaItems, deps: liveDeps(primary.sql), gatesOk: gates.ok, storageAllows: storage.allowNonessentialIngestion });
      },
    });
    const providerRequests = jobs.reduce((sum, job) => sum + job.providerRequests, 0);
    const failed = jobs.some((job) => job.providerRequests > 0 && job.imported === false && !("retryEligible" in job && job.retryEligible === true));
    console.log(JSON.stringify({ ok: !failed, providerRequests, jobs }));
    if (failed) process.exitCode = 2;
    } finally {
      await store.releaseLock("collection:cloud", "github-actions");
    }
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "cloud_collection_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
