import { spawnSync } from "node:child_process";
import { evaluateApiStorageGate } from "../src/lib/api-management/storage-gate";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { recurringGate } from "../src/lib/workers/collection-policy";

loadLocalEnv();

function runOne(mode: "results" | "standings") {
  const child = spawnSync(
    "npx",
    ["tsx", "scripts/football-sync.ts", "--target=production", `--mode=${mode}`, "--apply", "--request-limit=1"],
    { encoding: "utf8", shell: true },
  );
  const text = `${child.stdout ?? ""}\n${child.stderr ?? ""}`.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]");
  const line = text.trim().split("\n").filter(Boolean).at(-1) ?? "";
  return { mode, status: child.status, summary: line.slice(0, 500) };
}

async function main() {
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) {
    console.log(JSON.stringify({ ok: true, providerRequests: 0, reason: "database_not_configured" }));
    return;
  }
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") {
      console.log(JSON.stringify({ ok: false, providerRequests: 0, reason: "production_host_not_verified" }));
      process.exitCode = 2;
      return;
    }
    const [size] = await primary.sql<{ bytes: string }[]>`select pg_database_size(current_database())::text as bytes`;
    const storage = evaluateApiStorageGate(Number(size?.bytes ?? 0));
    const gate = recurringGate({
      budgetToken: process.env.OWNER_COLLECTION_BUDGET_APPROVAL,
      syncToken: process.env.OWNER_FOOTBALL_SYNC_PRODUCTION_APPROVAL,
      paused: process.env.OWNER_SCHEDULER_PAUSE === "PAUSE",
      storageAllows: storage.allowNonessentialIngestion,
      footballDataKey: Boolean(process.env.FOOTBALL_DATA_KEY_01?.trim()),
    });
    if (!gate.executeFootballData) {
      console.log(JSON.stringify({
        ok: true,
        providerRequests: 0,
        executeFootballData: false,
        blockers: gate.blockers,
        media: "not_run_checkpoint_is_local",
        batchRetrieval: false,
        slice: gate.slice,
      }));
      return;
    }
    const results = runOne("results");
    const standings = runOne("standings");
    const ok = results.status === 0 && standings.status === 0;
    console.log(JSON.stringify({ ok, providerRequests: 2, results, standings }));
    if (!ok) process.exitCode = 2;
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "recurring_collection_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
