import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { neon } from "@neondatabase/serverless";
import { getTestBranchUrls, requireIsolatedTestBranch } from "../src/lib/db/test-branch";

async function main() {
  requireIsolatedTestBranch();
  const sql = neon(getTestBranchUrls().direct);

  const cols = (await sql`
    select column_name
    from information_schema.columns
    where table_schema = 'core' and table_name = 'entity_registry'
    order by ordinal_position
  `) as Array<{ column_name: string }>;

  const profileCols = (await sql`
    select column_name
    from information_schema.columns
    where table_schema = 'app' and table_name = 'user_profiles'
    order by ordinal_position
  `) as Array<{ column_name: string }>;

  const hist = (await sql`
    select id, left(hash, 12) as hash_prefix, created_at
    from drizzle.__drizzle_migrations
    order by created_at
  `) as Array<{ id: number; hash_prefix: string; created_at: string }>;

  const tableCount = (await sql`
    select count(*)::int as n
    from information_schema.tables
    where table_schema in ('core','matches','statistics','history','ingestion','system','app')
      and table_type = 'BASE TABLE'
  `) as Array<{ n: number }>;

  console.log(
    JSON.stringify(
      {
        entityRegistryColumns: cols.map((c) => c.column_name),
        userProfileColumns: profileCols.map((c) => c.column_name),
        history: hist,
        appTableCount: tableCount[0]?.n ?? 0,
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
