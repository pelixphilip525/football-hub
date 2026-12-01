/**
 * Phase 3.4 post-migration verification against PRIMARY Neon only.
 * Never prints connection strings or secrets.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { neon } from "@neondatabase/serverless";

const EXPECTED_TABLES: Record<string, number> = {
  app: 6,
  core: 26,
  history: 8,
  ingestion: 10,
  matches: 8,
  statistics: 10,
  system: 10,
};

async function main() {
  const url = process.env.DATABASE_DIRECT_URL?.trim();
  if (!url) {
    console.error(JSON.stringify({ ok: false, code: "MISSING_DIRECT" }));
    process.exit(2);
  }
  const host = new URL(url).hostname;
  if (!host.startsWith("ep-blue-frog-bi1rmaxd")) {
    console.error(
      JSON.stringify({
        ok: false,
        code: "WRONG_TARGET",
        hostPrefix: host.split(".")[0],
      }),
    );
    process.exit(2);
  }

  const sql = neon(url);
  const phase2Hash = createHash("sha256")
    .update(readFileSync("drizzle/0000_phase2_schemas.sql", "utf8"))
    .digest("hex");
  const phase3Hash = createHash("sha256")
    .update(readFileSync("drizzle/0001_phase3_football_schema.sql", "utf8"))
    .digest("hex");

  const history = (await sql`
    select id, hash, created_at::text as created_at
    from drizzle.__drizzle_migrations
    order by id
  `) as Array<{ id: number; hash: string; created_at: string }>;

  const tables = (await sql`
    select table_schema, count(*)::int as n
    from information_schema.tables
    where table_schema in ('core','matches','statistics','history','ingestion','system','app')
      and table_type = 'BASE TABLE'
    group by table_schema
    order by table_schema
  `) as Array<{ table_schema: string; n: number }>;

  const indexes = (await sql`
    select count(*)::int as n
    from pg_indexes
    where schemaname in ('core','matches','statistics','history','ingestion','system','app')
  `) as Array<{ n: number }>;

  const fks = (await sql`
    select count(*)::int as n
    from information_schema.table_constraints
    where constraint_type = 'FOREIGN KEY'
      and table_schema in ('core','matches','statistics','history','ingestion','system','app')
  `) as Array<{ n: number }>;

  const checks = (await sql`
    select count(*)::int as n
    from information_schema.table_constraints
    where constraint_type = 'CHECK'
      and table_schema in ('core','matches','statistics','history','ingestion','system','app')
  `) as Array<{ n: number }>;

  const uniques = (await sql`
    select count(*)::int as n
    from information_schema.table_constraints
    where constraint_type in ('UNIQUE', 'PRIMARY KEY')
      and table_schema in ('core','matches','statistics','history','ingestion','system','app')
  `) as Array<{ n: number }>;

  const phase2Tables = (await sql`
    select
      (select count(*)::int from core.entity_registry) as entity_registry,
      (select count(*)::int from ingestion.sync_checkpoints) as sync_checkpoints,
      (select count(*)::int from system.infrastructure_meta) as infrastructure_meta,
      (select count(*)::int from app.user_profiles) as user_profiles
  `) as Array<{
    entity_registry: number;
    sync_checkpoints: number;
    infrastructure_meta: number;
    user_profiles: number;
  }>;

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
      and n.nspname in ('app','core','matches','statistics','history','ingestion','system','drizzle')
    group by n.nspname
    order by n.nspname
  `) as Array<{
    schema: string;
    total_bytes: string | number | bigint;
    table_bytes: string | number | bigint;
    index_bytes: string | number | bigint;
  }>;

  const tablesBySchema = Object.fromEntries(
    tables.map((t) => [t.table_schema, t.n]),
  ) as Record<string, number>;
  const totalAppTables = tables.reduce((a, t) => a + Number(t.n), 0);
  const tableDistributionOk = Object.entries(EXPECTED_TABLES).every(
    ([schema, n]) => tablesBySchema[schema] === n,
  );

  const budget = Number(process.env.NEON_STORAGE_BUDGET_BYTES || 1_073_741_824);
  const databaseBytes = Number(dbSize[0]?.bytes ?? 0);

  const ok =
    history.length === 2 &&
    history.some((h) => h.hash === phase2Hash) &&
    history.some((h) => h.hash === phase3Hash) &&
    totalAppTables === 78 &&
    tableDistributionOk &&
    Number(indexes[0]?.n ?? 0) === 197 &&
    Number(fks[0]?.n ?? 0) === 114 &&
    Number(uniques[0]?.n ?? 0) === 84;

  console.log(
    JSON.stringify(
      {
        ok,
        phase: "3.4-primary-verify",
        target: "primary",
        targetPrefix: host.split(".")[0],
        historyCount: history.length,
        historyHashes: history.map((h) => h.hash),
        phase2HashPresent: history.some((h) => h.hash === phase2Hash),
        phase3HashPresent: history.some((h) => h.hash === phase3Hash),
        phase2HashLocal: phase2Hash,
        phase3HashLocal: phase3Hash,
        tablesBySchema,
        expectedTablesBySchema: EXPECTED_TABLES,
        tableDistributionOk,
        totalAppTables,
        indexCount: indexes[0]?.n ?? 0,
        foreignKeyCount: fks[0]?.n ?? 0,
        checkConstraintCount: checks[0]?.n ?? 0,
        uniqueOrPkCount: uniques[0]?.n ?? 0,
        phase2RowCounts: phase2Tables[0],
        storageAfterBytes: databaseBytes,
        storageBudgetBytes: budget,
        storageAfterPercent:
          Math.round((databaseBytes / Math.max(budget, 1)) * 10_000) / 100,
        storageBySchema: bySchema.map((r) => ({
          schema: r.schema,
          totalBytes: Number(r.total_bytes),
          tableBytes: Number(r.table_bytes),
          indexBytes: Number(r.index_bytes),
        })),
      },
      null,
      2,
    ),
  );

  if (!ok) process.exit(2);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
