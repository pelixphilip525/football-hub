import { loadLocalEnv } from "../../src/lib/env/load-local";
loadLocalEnv();
import { openPrimaryAndTestTargets } from "../../src/lib/db/target-client";

async function main() {
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const rows = await primary.sql`
      select c.slug, co.iso2, er.canonical_key
      from core.competitions c
      join core.countries co on co.id = c.country_id
      join core.entity_registry er on er.id = c.entity_id
      where c.slug in ('bundesliga','austrian-bundesliga')
      order by c.slug
    `;
    const conflicts = await primary.sql`
      select id::text, status, entity_kind from ingestion.data_conflicts order by created_at
    `;
    const quota = await primary.sql`
      select provider_code, name, daily_limit, minute_limit
      from system.api_quota_groups where provider_code='football_data'
    `;
    const counts = await primary.sql`
      select
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.players where date_of_birth is not null) as dob,
        (select count(*)::int from core.player_nationalities) as nats,
        (select count(*)::int from ingestion.data_conflicts where status='open') as open_conflicts
    `;
    console.log(JSON.stringify({ rows, conflicts, quota, counts }, null, 2));
  } finally {
    await primary.end();
    await test.end();
  }
}
main();
