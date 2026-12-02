/**
 * Measured storage on known endpoints. Does not claim Neon plan limits.
 * Never logs connection strings.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { evaluateStorageUsage } from "../src/lib/db/storage-budget";

async function measure(label: string, url: string | undefined) {
  if (!url?.trim()) return { label, ok: false, reason: "missing_url" };
  const id = parseEndpointIdentity(url);
  const sql = postgres(url, { max: 1, connect_timeout: 30, onnotice: () => undefined });
  try {
    const size = await sql`select pg_database_size(current_database())::bigint as bytes`;
    const dbs = await sql`
      select datname, pg_database_size(datname)::bigint as bytes
      from pg_database
      where datistemplate = false
      order by datname
    `;
    return {
      label,
      ok: true,
      hostFingerprint: id.hostFingerprint,
      currentDatabase: id.databaseName,
      currentDatabaseBytes: Number(size[0]?.bytes ?? 0),
      databases: dbs.map((d) => ({
        name: String(d.datname),
        bytes: Number(d.bytes),
      })),
      endpointSumBytes: dbs.reduce((a, d) => a + Number(d.bytes), 0),
    };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function main() {
  const primary = await measure("primary", process.env.DATABASE_DIRECT_URL);
  const test = await measure("test", process.env.TEST_DATABASE_DIRECT_URL);
  const restore = await measure("restore", process.env.RESTORE_DATABASE_DIRECT_URL);
  const sums = [primary, test, restore]
    .filter((m) => "endpointSumBytes" in m)
    .map((m) => Number((m as { endpointSumBytes: number }).endpointSumBytes));
  const measuredProjectishBytes = sums.reduce((a, b) => a + b, 0);
  const budget = Number(process.env.NEON_STORAGE_BUDGET_BYTES ?? 1_073_741_824);
  const evalBudget = evaluateStorageUsage(measuredProjectishBytes, budget);
  const evidence = {
    phase: "6.4a-r",
    at: new Date().toISOString(),
    primary,
    test,
    restore,
    measuredSumAcrossKnownEndpointsBytes: measuredProjectishBytes,
    planningBudgetBytes: budget,
    planningEvaluation: evalBudget,
    neonPlanLimitBytes: null,
    neonComputeUsage: null,
    neonComputeAllowance: null,
    neonBranchCount: null,
    insufficientForGateF:
      "Neon console project storage/compute limits were not available via SQL. Measured sum is not the billing project size. Gate F cannot pass on planning budget alone.",
    ownerRequired: [
      "Neon Console → Project → Settings/Monitoring: storage used, storage limit, compute used, compute limit, branch count",
    ],
  };
  await mkdir(join(process.cwd(), "docs/ops"), { recursive: true });
  await writeFile(
    join(process.cwd(), "docs/ops/phase64a-capacity-evidence.json"),
    JSON.stringify(evidence, null, 2),
  );
  console.log(JSON.stringify(evidence, null, 2));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
