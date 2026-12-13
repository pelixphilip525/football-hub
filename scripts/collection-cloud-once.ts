import { createSqlStore } from "../src/lib/api-management";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { collectOneMappedFixtureEvents } from "../src/lib/workers/bounded-events";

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
    const store = createSqlStore(primary.sql);
    const result = await collectOneMappedFixtureEvents(primary.sql, store, { details: true });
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
