import { createSqlStore } from "../src/lib/api-management";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { scheduleTick } from "../src/lib/ingestion/schedule-policy";
import { enqueueWorkload } from "../src/lib/workers/run-cycle";

loadLocalEnv();

const PLANS = [
  { name: "current-results", workload: "current_results" },
  { name: "official-standings", workload: "official_standings" },
];

async function main() {
  const token = process.env.OWNER_SCHEDULER_ACTIVATION ?? null;
  if (token !== "OWNER_SCHEDULER_ACTIVATION_OK") {
    console.log(JSON.stringify({ ...scheduleTick({ production: true, activationToken: token, enabledCount: 0 }), providerRequests: 0 }));
    return;
  }
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) process.exit(2);
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") process.exit(2);
    const rows = await primary.sql<{ name: string }[]>`
      select name from system.collection_schedules
      where enabled = true and name in ('current-results', 'official-standings')`;
    const decision = scheduleTick({ production: true, activationToken: token, enabledCount: rows.length });
    if (!decision.executed) {
      console.log(JSON.stringify({ ...decision, providerRequests: 0 }));
      return;
    }
    const store = createSqlStore(primary.sql);
    const queued: string[] = [];
    for (const row of rows) {
      const plan = PLANS.find((item) => item.name === row.name);
      if (!plan) continue;
      await enqueueWorkload(store, plan.workload, `${plan.workload}:schedule`);
      queued.push(plan.workload);
    }
    console.log(JSON.stringify({ ...decision, queued, providerRequests: 0 }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "schedule_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
