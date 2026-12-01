/**
 * Phase 3.4 primary pre-migration baseline (read-only).
 * Never prints connection strings or secrets.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { neon } from "@neondatabase/serverless";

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
  const budget = Number(process.env.NEON_STORAGE_BUDGET_BYTES || 1_073_741_824);

  const size = (await sql`
    select pg_database_size(current_database())::bigint as bytes
  `) as Array<{ bytes: string | number | bigint }>;

  const tables = (await sql`
    select n.nspname as schema, c.relname as table
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r'
      and n.nspname in ('app','core','matches','statistics','history','ingestion','system')
    order by 1, 2
  `) as Array<{ schema: string; table: string }>;

  const history = (await sql`
    select id, hash, created_at::text as created_at
    from drizzle.__drizzle_migrations
    order by id
  `) as Array<{ id: number; hash: string; created_at: string }>;

  const profiles = (await sql`
    select count(*)::int as n from app.user_profiles
  `) as Array<{ n: number }>;

  // Phase 2 foundation only — favorites arrive with Phase 3.
  const phase2TablesExpected = [
    "core.entity_registry",
    "ingestion.sync_checkpoints",
    "system.infrastructure_meta",
    "app.user_profiles",
  ];
  const missingPhase2 = phase2TablesExpected.filter(
    (name) => !tables.some((t) => `${t.schema}.${t.table}` === name),
  );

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

  const bytes = Number(size[0]?.bytes ?? 0);
  const recoveryPointRecordedAt = new Date().toISOString();
  const ok =
    tables.length === 4 &&
    history.length === 1 &&
    missingPhase2.length === 0 &&
    history[0]?.hash ===
      "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be";

  console.log(
    JSON.stringify(
      {
        ok,
        targetPrefix: host.split(".")[0],
        appliedTables: tables.map((t) => `${t.schema}.${t.table}`),
        appliedTableCount: tables.length,
        historyCount: history.length,
        historyHashes: history.map((h) => h.hash),
        userProfilesCount: profiles[0]?.n ?? 0,
        phase2TablesIntact: missingPhase2.length === 0,
        missingPhase2Tables: missingPhase2,
        storageBeforeBytes: bytes,
        storageBudgetBytes: budget,
        storageBeforePercent:
          Math.round((bytes / Math.max(budget, 1)) * 10_000) / 100,
        storageBySchema: bySchema.map((r) => ({
          schema: r.schema,
          totalBytes: Number(r.total_bytes),
          tableBytes: Number(r.table_bytes),
          indexBytes: Number(r.index_bytes),
        })),
        recovery: {
          mechanism: "neon-instant-restore-pitr",
          planAssumption: "free-tier-6h-history-window",
          paidInfrastructure: false,
          neonApiKeyPresent: false,
          preMigrationRecoveryPointIso: recoveryPointRecordedAt,
          note: "Restore via Neon Console Backup & Restore within history window if migrate fails. Do not auto-reset.",
        },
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
