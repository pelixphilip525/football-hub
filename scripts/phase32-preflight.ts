/**
 * Phase 3.2 preflight against isolated Neon branch only.
 * Never prints connection strings or secrets.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { neon } from "@neondatabase/serverless";
import {
  assertIsolatedTestBranchGate,
  getTestBranchUrls,
} from "../src/lib/db/test-branch";

type SqlClient = {
  (strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown>;
};

async function measureStorage(sql: SqlClient) {
  const dbSize = (await sql`
    select pg_database_size(current_database())::bigint as bytes
  `) as Array<{ bytes: string | number | bigint }>;
  const bySchema = (await sql`
    select
      n.nspname as schema,
      coalesce(sum(pg_total_relation_size(c.oid)), 0)::bigint as total_bytes,
      coalesce(sum(pg_relation_size(c.oid)), 0)::bigint as table_bytes,
      coalesce(sum(pg_indexes_size(c.oid)), 0)::bigint as index_bytes
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p', 'm')
      and n.nspname in ('core','matches','statistics','history','ingestion','system','app','drizzle','public')
    group by n.nspname
    order by n.nspname
  `) as Array<{
    schema: string;
    total_bytes: string | number | bigint;
    table_bytes: string | number | bigint;
    index_bytes: string | number | bigint;
  }>;
  return {
    databaseBytes: Number(dbSize[0]?.bytes ?? 0),
    bySchema: bySchema.map((r) => ({
      schema: r.schema,
      totalBytes: Number(r.total_bytes),
      tableBytes: Number(r.table_bytes),
      indexBytes: Number(r.index_bytes),
    })),
  };
}

async function main() {
  const gate = assertIsolatedTestBranchGate();
  if (!gate.ok) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          phase: "3.2-preflight",
          blocked: true,
          code: gate.code,
          message: gate.message,
          ownerAction:
            "Create Neon branch phase3-migration-test and set TEST_DATABASE_URL + TEST_DATABASE_DIRECT_URL (distinct from production). Do not overwrite DATABASE_URL.",
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }

  const urls = getTestBranchUrls();
  const sql = neon(urls.direct);

  const phase2Sql = readFileSync("drizzle/0000_phase2_schemas.sql", "utf8");
  const phase3Sql = readFileSync("drizzle/0001_phase3_football_schema.sql", "utf8");
  const phase2Hash = createHash("sha256").update(phase2Sql).digest("hex");
  const phase3Hash = createHash("sha256").update(phase3Sql).digest("hex");

  const identity = (await sql`
    select
      current_database() as database_name,
      current_user as db_user,
      inet_server_addr()::text as server_addr,
      version() as version
  `) as Array<{
    database_name: string;
    db_user: string;
    server_addr: string | null;
    version: string;
  }>;

  const schemas = (await sql`
    select nspname
    from pg_namespace
    where nspname in ('core','matches','statistics','history','ingestion','system','app','drizzle')
    order by nspname
  `) as Array<{ nspname: string }>;

  const tables = (await sql`
    select table_schema, table_name
    from information_schema.tables
    where table_schema in ('core','matches','statistics','history','ingestion','system','app')
      and table_type = 'BASE TABLE'
    order by table_schema, table_name
  `) as Array<{ table_schema: string; table_name: string }>;

  let history: Array<{ id: number; hash: string; created_at: string }> = [];
  try {
    history = (await sql`
      select id, hash, created_at
      from drizzle.__drizzle_migrations
      order by created_at
    `) as typeof history;
  } catch {
    history = [];
  }

  const storage = await measureStorage(sql);
  const budget = Number(process.env.NEON_STORAGE_BUDGET_BYTES || 1_073_741_824);

  const phase2Expected = [
    "core.entity_registry",
    "ingestion.sync_checkpoints",
    "system.infrastructure_meta",
    "app.user_profiles",
  ];
  const tableSet = new Set(tables.map((t) => `${t.table_schema}.${t.table_name}`));
  const phase2Present = phase2Expected.every((t) => tableSet.has(t));
  const phase3Markers = [
    "core.teams",
    "matches.matches",
    "statistics.player_match_statistics",
    "history.transfers",
  ];
  const phase3Hits = phase3Markers.filter((t) => tableSet.has(t));

  const destructive =
    /\bDROP\s+TABLE\b/i.test(phase3Sql) ||
    /\bTRUNCATE\b/i.test(phase3Sql) ||
    /\bDROP\s+COLUMN\b/i.test(phase3Sql);

  const report = {
    ok: true,
    phase: "3.2-preflight",
    target: "isolated-test-branch",
    expectedBranchName: gate.expectedBranchName,
    endpointDistinctFromProduction: true,
    testHosts: {
      pooled: gate.testPooled.hostFingerprint.replace(/[a-f0-9]{12,}/gi, "***"),
      direct: gate.testDirect.hostFingerprint.replace(/[a-f0-9]{12,}/gi, "***"),
      pooledIsPooler: gate.testPooled.isPooler,
      directIsPooler: gate.testDirect.isPooler,
    },
    identity: {
      databaseName: identity[0]?.database_name,
      // server_addr / version are non-secret operational metadata
      hasServerAddr: Boolean(identity[0]?.server_addr),
      versionPrefix: String(identity[0]?.version || "").split(",")[0],
    },
    schemas: schemas.map((s) => s.nspname),
    appliedTableCount: tables.length,
    phase2TablesPresent: phase2Present,
    phase3AlreadyApplied: phase3Hits.length === phase3Markers.length,
    phase3Partial: phase3Hits.length > 0 && phase3Hits.length < phase3Markers.length,
    migrationHistoryCount: history.length,
    phase2HashLocal: phase2Hash,
    phase3HashLocal: phase3Hash,
    phase2HashInHistory: history.some((h) => h.hash === phase2Hash),
    phase3HashInHistory: history.some((h) => h.hash === phase3Hash),
    storageBeforeBytes: storage.databaseBytes,
    storageBudgetBytes: budget,
    storageBeforePercent:
      Math.round((storage.databaseBytes / Math.max(budget, 1)) * 10_000) / 100,
    storageBySchema: storage.bySchema,
    phase3SqlDestructive: destructive,
    note: "Ready for isolated migrate only when phase3AlreadyApplied=false and phase2TablesPresent=true.",
  };

  console.log(JSON.stringify(report, null, 2));

  if (!phase2Present) {
    console.error("Phase 2 foundation tables missing on test branch.");
    process.exit(1);
  }
  if (destructive) {
    console.error("Phase 3 SQL contains destructive operations — refusing.");
    process.exit(1);
  }
  if (report.phase3Partial) {
    console.error("Phase 3 appears partially applied on test branch.");
    process.exit(1);
  }

  // Phase 3.3 clean rehearsal requires a Phase-2-only baseline.
  const cleanBaseline =
    !report.phase3AlreadyApplied &&
    report.appliedTableCount === 4 &&
    report.migrationHistoryCount === 1 &&
    report.phase2HashInHistory &&
    !report.phase3HashInHistory;
  if (!cleanBaseline) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          blocked: true,
          code: "not_clean_phase2_baseline",
          message:
            "Test branch is not a clean Phase 2 baseline. Reset/recreate phase3-migration-test from primary (Phase 2 only), keep TEST_* URLs pointing at the new branch, then re-run preflight.",
          observed: {
            appliedTableCount: report.appliedTableCount,
            migrationHistoryCount: report.migrationHistoryCount,
            phase3AlreadyApplied: report.phase3AlreadyApplied,
            phase3HashInHistory: report.phase3HashInHistory,
          },
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
