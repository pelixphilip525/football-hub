import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { neon } from "@neondatabase/serverless";
import { createHash } from "node:crypto";

type SafeTarget = {
  label: string;
  database: string;
  hostHasPooler: boolean;
  hostFingerprint: string;
  endpointIdHint: string | null;
};

function safeTarget(label: string, url: string | undefined): SafeTarget | null {
  if (!url?.trim()) return null;
  const parsed = new URL(url.replace(/^postgresql:/, "postgres:"));
  const host = parsed.hostname;
  const endpointIdHint = host.split(".")[0]?.replace(/-pooler$/, "") ?? null;
  return {
    label,
    database: parsed.pathname.replace(/^\//, ""),
    hostHasPooler: host.includes("-pooler"),
    hostFingerprint: createHash("sha256").update(host).digest("hex").slice(0, 12),
    endpointIdHint,
  };
}

async function inspect(url: string) {
  const sql = neon(url);

  const version = await sql`select version() as version, current_database() as database, current_user as db_user`;
  const schemas = await sql`
    select nspname as schema_name
    from pg_namespace
    where nspname not like 'pg_%' and nspname <> 'information_schema'
    order by nspname
  `;
  const tables = await sql`
    select table_schema, table_name
    from information_schema.tables
    where table_schema not in ('pg_catalog', 'information_schema')
      and table_type = 'BASE TABLE'
    order by table_schema, table_name
  `;
  const indexes = await sql`
    select schemaname, tablename, indexname
    from pg_indexes
    where schemaname not in ('pg_catalog', 'information_schema')
    order by schemaname, tablename, indexname
  `;
  const extensions = await sql`select extname, extversion from pg_extension order by extname`;
  const storage = await sql`
    select
      pg_size_pretty(pg_database_size(current_database())) as database_size_pretty,
      pg_database_size(current_database()) as database_size_bytes
  `;
  const relationSizes = await sql`
    select
      n.nspname as schema_name,
      c.relname as relation_name,
      pg_size_pretty(pg_total_relation_size(c.oid)) as total_size
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('core','matches','statistics','history','ingestion','system','app','public','drizzle')
      and c.relkind in ('r','i','m')
    order by pg_total_relation_size(c.oid) desc
    limit 20
  `;
  const drizzleHistory = await sql`
    select to_regclass('drizzle.__drizzle_migrations')::text as migrations_table
  `;
  let migrationRows: unknown[] = [];
  if (drizzleHistory[0]?.migrations_table) {
    migrationRows = await sql`select id, hash, created_at from drizzle.__drizzle_migrations order by created_at`;
  }
  const privileges = await sql`
    select
      has_database_privilege(current_user, current_database(), 'CREATE') as can_create,
      has_database_privilege(current_user, current_database(), 'CONNECT') as can_connect,
      has_database_privilege(current_user, current_database(), 'TEMP') as can_temp,
      current_setting('is_superuser') as is_superuser
  `;
  const schemaCreateProbe = await sql`
    select has_schema_privilege(current_user, 'public', 'CREATE') as public_create
  `;
  const uuidFn = await sql`
    select to_regprocedure('gen_random_uuid()') is not null as has_gen_random_uuid
  `;
  const identity = await sql`
    select
      current_database() as database,
      inet_server_addr()::text as server_addr,
      inet_server_port() as server_port
  `;

  return {
    version: version[0],
    identity: identity[0],
    schemas: schemas.map((s) => s.schema_name),
    tables,
    indexes,
    extensions,
    storage: storage[0],
    relationSizes,
    drizzleMigrationsTable: drizzleHistory[0]?.migrations_table ?? null,
    migrationRows,
    privileges: { ...privileges[0], ...schemaCreateProbe[0] },
    hasGenRandomUuid: Boolean(uuidFn[0]?.has_gen_random_uuid),
  };
}

async function main() {
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  const roleUrls = {
    DATABASE_CORE_URL: Boolean(process.env.DATABASE_CORE_URL?.trim()),
    DATABASE_MATCHES_URL: Boolean(process.env.DATABASE_MATCHES_URL?.trim()),
    DATABASE_STATISTICS_URL: Boolean(process.env.DATABASE_STATISTICS_URL?.trim()),
    DATABASE_HISTORY_URL: Boolean(process.env.DATABASE_HISTORY_URL?.trim()),
    DATABASE_SYSTEM_URL: Boolean(process.env.DATABASE_SYSTEM_URL?.trim()),
  };

  const pooledTarget = safeTarget("pooled", pooled);
  const directTarget = safeTarget("direct", direct);

  const sameDatabase =
    pooledTarget && directTarget
      ? pooledTarget.database === directTarget.database &&
        pooledTarget.endpointIdHint === directTarget.endpointIdHint
      : null;

  const directInspect = direct ? await inspect(direct) : null;
  const pooledInspect = pooled
    ? {
        version: (await neon(pooled)`select current_database() as database, version() as version`)[0],
      }
    : null;

  console.log(
    JSON.stringify(
      {
        targets: { pooledTarget, directTarget, sameDatabase, roleUrlsConfigured: roleUrls },
        directInspect,
        pooledQuick: pooledInspect,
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
      message: error instanceof Error ? error.message : "unknown",
    }),
  );
  process.exit(1);
});
