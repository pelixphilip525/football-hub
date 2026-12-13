import { createSqlStore } from "../src/lib/api-management";
import { evaluateApiStorageGate } from "../src/lib/api-management/storage-gate";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { collectOneMappedFixtureEvents } from "../src/lib/workers/bounded-events";
import { recurringGate } from "../src/lib/workers/collection-policy";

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
    const store = createSqlStore(primary.sql);
    const result = await collectOneMappedFixtureEvents(primary.sql, store, { details: true, budget: gate.slice.matchDetailDaily });
    const ok = result.imported === true || result.reason === "budget_complete";
    console.log(JSON.stringify({ ok, ...result }));
    if (!ok) process.exit(2);
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "cloud_collection_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
