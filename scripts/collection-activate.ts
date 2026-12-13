import { loadLocalEnv } from "../src/lib/env/load-local";
import { openDatabaseTarget } from "../src/lib/db/target-client";

loadLocalEnv();

const PLANS = [
  { name: "current-results", budget: 8 },
  { name: "official-standings", budget: 8 },
];

async function main() {
  if (process.env.OWNER_SCHEDULER_ACTIVATION !== "OWNER_SCHEDULER_ACTIVATION_OK") {
    console.log(JSON.stringify({ ok: false, enabled: 0, reason: "OWNER_SCHEDULER_ACTIVATION=OWNER_SCHEDULER_ACTIVATION_OK is required" }));
    process.exit(2);
  }
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) process.exit(2);
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") process.exit(2);
    for (const plan of PLANS) {
      await primary.sql`
        insert into system.collection_schedules (name, frequency_minutes, time_zone, request_budget, concurrency, enabled)
        values (${plan.name}, 1440, 'UTC', ${plan.budget}, 1, true)
        on conflict (name) do update set enabled = true, frequency_minutes = 1440, request_budget = ${plan.budget}, updated_at = now()`;
    }
    const rows = await primary.sql<{ enabled: number }[]>`select count(*)::int as enabled from system.collection_schedules where enabled = true`;
    console.log(JSON.stringify({ ok: true, enabled: rows[0]?.enabled ?? 0, schedules: PLANS.map((plan) => plan.name) }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "activation_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
