import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
import postgres from "postgres";
import { withDatabaseName } from "../src/lib/ingestion/restore-target";

async function main() {
  const adminUrl = process.env.RESTORE_DATABASE_DIRECT_URL!.trim();
  const names = ["football_hub_phase63c4c_restore", "football_hub_phase64a_restore"];
  const out = [];
  for (const name of names) {
    const admin = postgres(adminUrl, { max: 1, connect_timeout: 20, onnotice: () => undefined });
    try {
      const exists = await admin`select 1 from pg_database where datname = ${name} limit 1`;
      if (!exists[0]) {
        out.push({ name, exists: false });
        continue;
      }
    } finally {
      await admin.end({ timeout: 5 });
    }
    const sql = postgres(withDatabaseName(adminUrl, name), {
      max: 1,
      connect_timeout: 20,
      onnotice: () => undefined,
    });
    try {
      const rows = await sql`
        select count(*)::int as c
        from information_schema.tables
        where table_schema in ('app','core','matches','statistics','history','ingestion','system','drizzle')
          and table_type = 'BASE TABLE'
      `;
      out.push({ name, exists: true, tableCount: Number(rows[0]?.c ?? 0) });
    } finally {
      await sql.end({ timeout: 5 });
    }
  }
  console.log(JSON.stringify({ ok: true, databases: out }, null, 2));
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
