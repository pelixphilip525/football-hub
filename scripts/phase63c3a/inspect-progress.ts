import { loadLocalEnv } from "../../src/lib/env/load-local";
loadLocalEnv();
import { openPrimaryAndTestTargets } from "../../src/lib/db/target-client";

async function main() {
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const counts = await primary.sql`
      select
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.player_season_memberships) as memberships,
        (select count(*)::int from core.coach_appointments) as appointments,
        (select count(*)::int from ingestion.external_entity_ids) as maps,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select pg_database_size(current_database())::bigint) as bytes
    `;
    const cps = await primary.sql`
      select workload, status, cursor, updated_at
      from ingestion.sync_checkpoints
      where workload like 'phase63c3a%'
      order by updated_at
    `;
    const clubs = await primary.sql`
      select t.slug, count(*)::int as members
      from core.player_season_memberships m
      join core.teams t on t.id = m.team_id
      where m.start_date = current_date
      group by t.slug
      order by t.slug
    `;
    console.log(JSON.stringify({ counts: counts[0], cps, clubs }, null, 2));
  } finally {
    await primary.end();
    await test.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
