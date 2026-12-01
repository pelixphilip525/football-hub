import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
import { neon } from "@neondatabase/serverless";
import { getTestBranchUrls, requireIsolatedTestBranch } from "../src/lib/db/test-branch";

async function main() {
  requireIsolatedTestBranch();
  const sql = neon(getTestBranchUrls().direct);
  const local = createHash("sha256")
    .update(readFileSync("drizzle/0001_phase3_football_schema.sql", "utf8"))
    .digest("hex");
  const history = await sql`
    select id, hash, created_at from drizzle.__drizzle_migrations order by created_at
  `;
  const tables = await sql`
    select count(*)::int as n from information_schema.tables
    where table_schema in ('core','matches','statistics','history','ingestion','system','app')
      and table_type = 'BASE TABLE'
  `;
  console.log(
    JSON.stringify(
      {
        historyCount: history.length,
        hashes: history.map((h) => ({
          id: h.id,
          prefix: String(h.hash).slice(0, 12),
          created_at: h.created_at,
        })),
        localPhase3ShaPrefix: local.slice(0, 12),
        localShaInHistory: history.some((h) => h.hash === local),
        appTableCount: tables[0]?.n,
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
