import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { neon } from "@neondatabase/serverless";

async function main() {
  const url = process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL;
  if (!url) {
    console.log(JSON.stringify({ ok: false, reason: "NO_DB" }));
    process.exit(1);
  }

  const normalized = url.replace(/^postgresql:/, "postgres:");
  const parsed = new URL(normalized);

  const sql = neon(url);

  const schemas = await sql`
    select nspname as schema_name
    from pg_namespace
    where nspname in (
      'core', 'matches', 'statistics', 'history',
      'ingestion', 'system', 'app', 'public', 'drizzle'
    )
    order by nspname
  `;

  const tables = await sql`
    select table_schema, table_name
    from information_schema.tables
    where table_schema in (
      'core', 'matches', 'statistics', 'history',
      'ingestion', 'system', 'app', 'drizzle'
    )
      and table_type = 'BASE TABLE'
    order by table_schema, table_name
  `;

  const indexes = await sql`
    select schemaname, indexname, tablename
    from pg_indexes
    where schemaname in (
      'core', 'matches', 'statistics', 'history',
      'ingestion', 'system', 'app'
    )
    order by schemaname, tablename, indexname
  `;

  const extensions = await sql`select extname from pg_extension order by extname`;

  const drizzleMigrations = await sql`
    select to_regclass('drizzle.__drizzle_migrations')::text as migrations_table
  `;

  const uuidFn = await sql`
    select to_regprocedure('gen_random_uuid()') is not null as has_gen_random_uuid
  `;

  console.log(
    JSON.stringify(
      {
        ok: true,
        target: {
          database: parsed.pathname.replace(/^\//, ""),
          hostHasPooler: parsed.hostname.includes("-pooler"),
          hostRegionHint: parsed.hostname.split(".").slice(-5).join("."),
          usingDirectUrl: Boolean(process.env.DATABASE_DIRECT_URL?.trim()),
        },
        existingSchemas: schemas.map((r) => r.schema_name),
        existingTables: tables,
        existingIndexes: indexes,
        extensions: extensions.map((r) => r.extname),
        drizzleMigrationsTable: drizzleMigrations[0]?.migrations_table ?? null,
        hasGenRandomUuid: Boolean(uuidFn[0]?.has_gen_random_uuid),
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(
    JSON.stringify({
      ok: false,
      message: error instanceof Error ? error.message : "unknown error",
    }),
  );
  process.exit(1);
});
