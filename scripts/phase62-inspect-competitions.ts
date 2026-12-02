import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
import postgres from "postgres";

async function main() {
  const sql = postgres(process.env.DATABASE_DIRECT_URL!, { max: 1, onnotice: () => undefined });
  try {
    const rows = await sql`
      select short_name, name, slug, id::text
      from core.competitions
      order by slug, short_name
    `;
    console.log(JSON.stringify({ competitions: rows }, null, 2));
    const seasons = await sql`
      select c.slug, c.short_name, s.label, count(cp.id)::int as participants
      from core.competition_seasons cs
      join core.competitions c on c.id = cs.competition_id
      join core.seasons s on s.id = cs.season_id
      left join core.competition_participants cp on cp.competition_season_id = cs.id
      group by c.slug, c.short_name, s.label
      order by c.slug, s.label
    `;
    console.log(JSON.stringify({ seasons }, null, 2));
    const conflicts = await sql`
      select id::text, entity_kind, provider_code, left(coalesce(notes, ''), 200) as notes
      from ingestion.data_conflicts
      limit 10
    `.catch(async () => {
      const cols = await sql`
        select column_name from information_schema.columns
        where table_schema='ingestion' and table_name='data_conflicts'
      `;
      return [{ schema: cols }] as unknown as Array<Record<string, unknown>>;
    });
    console.log(JSON.stringify({ conflicts }, null, 2));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
