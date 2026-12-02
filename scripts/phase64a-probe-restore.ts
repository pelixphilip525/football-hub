import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
import postgres from "postgres";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";

async function main() {
  const url = process.env.RESTORE_DATABASE_DIRECT_URL?.trim();
  if (!url) {
    console.log(JSON.stringify({ ok: false, reason: "missing_restore_url" }));
    process.exit(2);
  }
  const id = parseEndpointIdentity(url);
  const sql = postgres(url, { max: 1, connect_timeout: 20, onnotice: () => undefined });
  try {
    const row = await sql`select current_database() as db, current_user as role`;
    const dbs = await sql`
      select datname from pg_database where datname like 'football_hub%' order by datname
    `;
    console.log(
      JSON.stringify({
        ok: true,
        hostFingerprint: id.hostFingerprint,
        databaseName: id.databaseName,
        currentDatabase: row[0]?.db,
        role: row[0]?.role,
        footballHubDbs: dbs.map((d) => String(d.datname)),
      }),
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}
main().catch((e) => {
  const code = e && typeof e === "object" && "code" in e ? String((e as { code?: unknown }).code) : null;
  const message = e instanceof Error ? e.message.slice(0, 200) : String(e);
  console.log(JSON.stringify({ ok: false, code, message: message.replace(/postgresql:\/\/\S+/g, "[REDACTED]") }));
  process.exit(1);
});
