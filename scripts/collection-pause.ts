import { loadLocalEnv } from "../src/lib/env/load-local";
import { openDatabaseTarget } from "../src/lib/db/target-client";

loadLocalEnv();

async function main() {
  if (process.env.OWNER_SCHEDULER_PAUSE !== "PAUSE") {
    console.log(JSON.stringify({ ok: false, enabled: null, reason: "OWNER_SCHEDULER_PAUSE=PAUSE is required" }));
    process.exit(2);
  }
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) process.exit(2);
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") process.exit(2);
    const rows = await primary.sql<{ enabled: number }[]>`
      update system.collection_schedules
      set enabled = false, updated_at = now()
      where enabled = true
      returning 1`;
    const remaining = await primary.sql<{ enabled: number }[]>`select count(*)::int as enabled from system.collection_schedules where enabled = true`;
    console.log(JSON.stringify({ ok: true, paused: rows.length, enabled: remaining[0]?.enabled ?? null }));
  } finally {
    await primary.end();
  }
}

main().catch(() => process.exit(1));
