/**
 * Post-migration structure + storage verification on isolated test branch.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { neon } from "@neondatabase/serverless";
import { getTestBranchUrls, requireIsolatedTestBranch } from "../src/lib/db/test-branch";

async function main() {
  const gate = requireIsolatedTestBranch();
  const urls = getTestBranchUrls();
  const sql = neon(urls.direct);

  const phase2Hash = createHash("sha256")
    .update(readFileSync("drizzle/0000_phase2_schemas.sql", "utf8"))
    .digest("hex");
  const phase3Hash = createHash("sha256")
    .update(readFileSync("drizzle/0001_phase3_football_schema.sql", "utf8"))
    .digest("hex");

  const history = await sql`
    select id, hash, created_at
    from drizzle.__drizzle_migrations
    order by created_at
  `;

  const tables = await sql`
    select table_schema, count(*)::int as n
    from information_schema.tables
    where table_schema in ('core','matches','statistics','history','ingestion','system','app')
      and table_type = 'BASE TABLE'
    group by table_schema
    order by table_schema
  `;

  const indexes = await sql`
    select count(*)::int as n
    from pg_indexes
    where schemaname in ('core','matches','statistics','history','ingestion','system','app')
  `;

  const fks = await sql`
    select count(*)::int as n
    from information_schema.table_constraints
    where constraint_type = 'FOREIGN KEY'
      and table_schema in ('core','matches','statistics','history','ingestion','system','app')
  `;

  const checks = await sql`
    select count(*)::int as n
    from information_schema.table_constraints
    where constraint_type = 'CHECK'
      and table_schema in ('core','matches','statistics','history','ingestion','system','app')
  `;

  const uniques = await sql`
    select count(*)::int as n
    from information_schema.table_constraints
    where constraint_type in ('UNIQUE', 'PRIMARY KEY')
      and table_schema in ('core','matches','statistics','history','ingestion','system','app')
  `;

  const dbSize = await sql`
    select pg_database_size(current_database())::bigint as bytes
  `;

  const largest = await sql`
    select
      n.nspname as schema,
      c.relname as relation,
      pg_total_relation_size(c.oid)::bigint as total_bytes,
      pg_relation_size(c.oid)::bigint as table_bytes,
      pg_indexes_size(c.oid)::bigint as index_bytes
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r'
      and n.nspname in ('core','matches','statistics','history','ingestion','system','app')
    order by pg_total_relation_size(c.oid) desc
    limit 15
  `;

  const budget = Number(process.env.NEON_STORAGE_BUDGET_BYTES || 1_073_741_824);
  const databaseBytes = Number(dbSize[0]?.bytes ?? 0);

  console.log(
    JSON.stringify(
      {
        ok: true,
        phase: "3.2-verify",
        target: "isolated-test-branch",
        expectedBranchName: gate.expectedBranchName,
        historyCount: history.length,
        phase2HashPresent: history.some((h) => h.hash === phase2Hash),
        phase3HashPresent: history.some((h) => h.hash === phase3Hash),
        tablesBySchema: Object.fromEntries(tables.map((t) => [t.table_schema, t.n])),
        totalAppTables: tables.reduce((a, t) => a + Number(t.n), 0),
        indexCount: indexes[0]?.n ?? 0,
        foreignKeyCount: fks[0]?.n ?? 0,
        checkConstraintCount: checks[0]?.n ?? 0,
        uniqueOrPkCount: uniques[0]?.n ?? 0,
        storageAfterBytes: databaseBytes,
        storageBudgetBytes: budget,
        storageAfterPercent:
          Math.round((databaseBytes / Math.max(budget, 1)) * 10_000) / 100,
        largestRelations: largest.map((r) => ({
          schema: r.schema,
          relation: r.relation,
          totalBytes: Number(r.total_bytes),
          tableBytes: Number(r.table_bytes),
          indexBytes: Number(r.index_bytes),
        })),
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
