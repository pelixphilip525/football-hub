/**
 * One-shot cleanup: remove Phase 6.1 TEST-rehearsal rows accidentally written to
 * primary when getServerEnv() cache ignored wireDb() retargeting.
 * Only runs when primary matches the known partial footprint (empty matches).
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import postgres from "postgres";
import { getDirectDatabaseUrl } from "../src/lib/db/urls";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";

async function main() {
  if (process.env.OWNER_IMPORT_APPROVAL_TOKEN !== "OWNER_IMPORT_OK") {
    console.log(JSON.stringify({ ok: false, message: "OWNER_IMPORT_APPROVAL_TOKEN required" }));
    process.exit(2);
  }
  const url = getDirectDatabaseUrl();
  const id = parseEndpointIdentity(url);
  if (!id.hostFingerprint.includes("blue-frog")) {
    console.log(JSON.stringify({ ok: false, message: "Refusing cleanup — host is not primary fingerprint" }));
    process.exit(2);
  }

  const sql = postgres(url, { max: 1, idle_timeout: 20, connect_timeout: 30, onnotice: () => undefined });
  try {
    const counts = await sql`
      select
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.teams) as teams,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids
    `;
    const c = counts[0]!;
    if (Number(c.matches) !== 0) {
      console.log(JSON.stringify({ ok: false, message: "matches not empty — manual review required", counts: c }));
      process.exit(2);
    }
    if (Number(c.countries) === 0 && Number(c.competitions) === 0) {
      console.log(JSON.stringify({ ok: true, message: "primary already empty", counts: c }));
      return;
    }

    // Dependency-safe delete order for empty-football restoration
    await sql`delete from matches.match_scores`;
    await sql`delete from matches.match_status_history`;
    await sql`delete from matches.matches`;
    await sql`delete from core.competition_participants`;
    await sql`delete from core.stadiums`;
    await sql`delete from core.teams`;
    await sql`delete from core.competition_seasons`;
    await sql`delete from core.competitions`;
    await sql`delete from core.seasons`;
    await sql`delete from core.countries`;
    await sql`delete from core.regions`;
    await sql`delete from ingestion.source_provenance`;
    await sql`delete from ingestion.external_entity_ids`;
    await sql`delete from ingestion.import_errors`;
    await sql`delete from ingestion.import_batches`;
    await sql`delete from ingestion.sync_checkpoints where workload like 'phase61%'`;
    await sql`delete from core.entity_registry where entity_kind in (
      'country','region','competition','competition_season','club','national_team','team','stadium','match','participation'
    )`;

    const after = await sql`
      select
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.teams) as teams,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from core.entity_registry) as entity_registry
    `;
    console.log(
      JSON.stringify(
        {
          ok: true,
          cleanedHost: id.hostFingerprint,
          before: c,
          after: after[0],
          note: "Restored empty football footprint to match pre-import backup baseline",
        },
        null,
        2,
      ),
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
