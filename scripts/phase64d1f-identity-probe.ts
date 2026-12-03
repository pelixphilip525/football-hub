/** Read-only identity evidence for the four deferred Champions League clubs. */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

const NAMES = ["Celtic FC", "Royal Antwerp FC", "Girona FC", "Club Brugge KV"];

type Row = {
  team1: string;
  team2: string;
  homeProviderId: string | null;
  awayProviderId: string | null;
  externalId: string;
  roundName: string | null;
  stage: string;
  kickoffAt: string;
  homeFt: number | null;
  awayFt: number | null;
  homeEt: number | null;
  awayEt: number | null;
  homePen: number | null;
  awayPen: number | null;
};

function collect() {
  const years = [2023, 2024, 2025];
  const ids = new Map<string, Set<string>>();
  const fixtures: Array<Record<string, unknown>> = [];
  for (const year of years) {
    const rows = JSON.parse(
      readFileSync(join(process.cwd(), `.tmp/phase64d1/norm-fd-uefa-champions-league-${year}.json`), "utf8"),
    ) as Row[];
    for (const row of rows) {
      for (const side of ["team1", "team2"] as const) {
        const name = row[side];
        if (!NAMES.includes(name)) continue;
        const providerId = side === "team1" ? row.homeProviderId : row.awayProviderId;
        const set = ids.get(name) ?? new Set<string>();
        if (providerId) set.add(providerId);
        ids.set(name, set);
      }
      if (NAMES.includes(row.team1) || NAMES.includes(row.team2)) {
        fixtures.push({
          seasonStart: year,
          externalId: row.externalId,
          roundName: row.roundName,
          stage: row.stage,
          home: row.team1,
          away: row.team2,
          homeProviderId: row.homeProviderId,
          awayProviderId: row.awayProviderId,
          kickoffAt: row.kickoffAt,
          ft: [row.homeFt, row.awayFt],
          et: [row.homeEt, row.awayEt],
          pen: [row.homePen, row.awayPen],
        });
      }
    }
  }
  return {
    ids: Object.fromEntries([...ids].map(([name, set]) => [name, [...set]])),
    fixtureCount: fixtures.length,
    bySeason: {
      2023: fixtures.filter((row) => row.seasonStart === 2023).length,
      2024: fixtures.filter((row) => row.seasonStart === 2024).length,
      2025: fixtures.filter((row) => row.seasonStart === 2025).length,
    },
  };
}

async function main() {
  const local = collect();
  const sql = postgres(process.env.DATABASE_DIRECT_URL!, {
    max: 1,
    connect_timeout: 20,
    onnotice: () => undefined,
  });
  try {
    const clubs = await sql`
      select t.id::text, t.name, t.slug, c.name as country, c.iso2,
             p.website_url, p.city,
             (select count(*)::int from core.competition_participants cp where cp.team_id = t.id) as participation
      from core.teams t
      left join core.countries c on c.id = t.country_id
      left join core.club_profiles p on p.team_id = t.id
      where t.team_kind = 'club'
        and t.name = any(${NAMES}::text[])
      order by t.name
    `;
    const mappings = await sql`
      select t.name, e.provider_code, e.entity_kind, e.external_id
      from core.teams t
      join ingestion.external_entity_ids e on e.canonical_entity_id = t.entity_id
      where t.name = any(${NAMES}::text[])
      order by t.name, e.provider_code
    `;
    const comps = await sql`
      select t.name, comp.slug, comp.name as competition, s.label, co.iso2
      from core.teams t
      join core.competition_participants cp on cp.team_id = t.id
      join core.competition_seasons cs on cs.id = cp.competition_season_id
      join core.competitions comp on comp.id = cs.competition_id
      join core.seasons s on s.id = cs.season_id
      left join core.countries co on co.id = comp.country_id
      where t.name = any(${NAMES}::text[])
      order by t.name, comp.slug, s.label
    `;
    console.log(JSON.stringify({ local, clubs, mappings, comps }, null, 2));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
