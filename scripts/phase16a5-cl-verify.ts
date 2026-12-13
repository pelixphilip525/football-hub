import { readFileSync, writeFileSync } from "node:fs";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { openDatabaseTarget } from "../src/lib/db/target-client";

loadLocalEnv();

async function main() {
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) throw new Error("database-urls-missing");
  const db = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = db.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || db.identity.databaseName !== "neondb") throw new Error("wrong-target");
    const rows = await db.sql<{
      matches: number;
      clubs: number;
      standings: number;
      standing_rows: number;
      lask_links: number;
      lask_iso2: string | null;
      lask_name: string | null;
      match_links: number;
    }[]>`
      select
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from core.teams where team_kind = 'club' and is_archived = false) as clubs,
        (select count(*)::int from statistics.standings) as standings,
        (select count(*)::int from statistics.standing_rows) as standing_rows,
        (select count(*)::int from ingestion.external_entity_ids where provider_code = 'football_data' and entity_kind = 'club' and external_id = '2016') as lask_links,
        (select c.iso2 from core.teams t join core.countries c on c.id = t.country_id where t.id = '0eb9651a-04e6-4138-93b1-76993a15f20c') as lask_iso2,
        (select t.name from core.teams t where t.id = '0eb9651a-04e6-4138-93b1-76993a15f20c') as lask_name,
        (select count(*)::int from ingestion.external_entity_ids where provider_code = 'football_data' and entity_kind = 'match' and external_id = '575317') as match_links`;
    const row = rows[0];
    if (!row || row.matches !== 18072 || row.clubs !== 408 || row.standings !== 8 || row.lask_links !== 1 || row.lask_iso2 !== "AT" || row.lask_name !== "Lask Linz" || row.match_links !== 1) {
      console.log(JSON.stringify({ ok: false, ...row }));
      process.exit(1);
    }
    const planPath = "docs/ops/phase16a5-cl-identity.json";
    const plan = JSON.parse(readFileSync(planPath, "utf8")) as Record<string, unknown>;
    plan.replay = {
      source: "retained_response",
      providerRequests: 0,
      match575317: "inserted",
      officialStandings: row.standings,
      standingRows: row.standing_rows,
      matches: row.matches,
      clubs: row.clubs,
      countryUnchanged: true,
    };
    writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`);
    console.log(JSON.stringify({ ok: true, matches: row.matches, clubs: row.clubs, standings: row.standings, standingRows: row.standing_rows, laskLinks: row.lask_links, country: row.lask_iso2 }));
  } finally {
    await db.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "verify failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
