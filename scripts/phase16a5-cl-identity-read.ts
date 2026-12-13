import { loadLocalEnv } from "../src/lib/env/load-local";

loadLocalEnv();

import { readFileSync } from "node:fs";
import { openDatabaseTarget } from "../src/lib/db/target-client";

const TEAMS = [
  [86, "Real Madrid CF"], [81, "FC Barcelona"], [524, "Paris Saint-Germain FC"], [7397, "Como 1907"],
  [90, "Real Betis Balompié"], [4, "Borussia Dortmund"], [64, "Liverpool FC"], [498, "Sporting Clube de Portugal"],
  [57, "Arsenal FC"], [58, "Aston Villa FC"], [65, "Manchester City FC"], [610, "Galatasaray SK"],
  [108, "FC Internazionale Milano"], [503, "FC Porto"], [851, "Club Brugge KV"], [94, "Villarreal CF"],
  [613, "Fenerbahçe SK"], [5, "FC Bayern München"], [78, "Club Atlético de Madrid"], [66, "Manchester United FC"],
  [1887, "FK Shakhtar Donetsk"], [2016, "LASK Linz"], [10, "VfB Stuttgart"], [5720, "Viking FK"],
  [113, "SSC Napoli"], [721, "RB Leipzig"], [521, "Lille OSC"], [5721, "FK Bodø/Glimt"],
  [100, "AS Roma"], [546, "Racing Club de Lens"], [674, "PSV"], [930, "SK Slavia Praha"],
  [1899, "PAE AEK"], [675, "Feyenoord Rotterdam"], [10233, "Sabah FK"], [7509, "ŠK Slovan Bratislava"],
] as const;

async function main() {
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) throw new Error("Production database URLs are missing");
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") {
      throw new Error("Refusing read: database target is not production neondb");
    }
    const ids = TEAMS.map(([id]) => String(id));
    const names = TEAMS.map(([, name]) => name);
    const mapped = await primary.sql<{ external_id: string; team_id: string; name: string; has_country: boolean }[]>`
      select e.external_id, t.id::text as team_id, t.name, t.country_id is not null as has_country
      from ingestion.external_entity_ids e
      join core.teams t on t.entity_id = e.canonical_entity_id
      where e.provider_code = 'football_data'
        and e.entity_kind in ('club', 'national_team')
        and e.external_id = any(${ids})
        and t.is_archived = false`;
    const nameHits = await primary.sql<{ name: string; n: number; with_country: number; team_id: string | null; iso2: string | null }[]>`
      select lower(t.name) as name, count(*)::int as n, count(t.country_id)::int as with_country,
        case when count(*) = 1 then min(t.id::text) else null end as team_id,
        case when count(*) = 1 then min(c.iso2) else null end as iso2
      from core.teams t
      left join core.countries c on c.id = t.country_id
      where t.team_kind = 'club' and t.is_archived = false and lower(t.name) = any(${names.map((name) => name.toLowerCase())})
      group by lower(t.name)`;
    const byId = new Map(mapped.map((row) => [row.external_id, row]));
    const byName = new Map(nameHits.map((row) => [row.name, row]));
    const retained = JSON.parse(readFileSync(".tmp/football-sync/responses/production/football_data_CL_results_2026-11-28_2026-12-26.json", "utf8")) as {
      payload?: { matches?: Array<{ id: number; homeTeam?: { id: number; name: string }; awayTeam?: { id: number; name: string } }> };
    };
    const match = retained.payload?.matches?.find((item) => item.id === 575317);
    const rows = TEAMS.map(([id, name]) => {
      const external = byId.get(String(id));
      const named = byName.get(name.toLowerCase());
      return {
        externalId: String(id),
        providerName: name,
        mappedTeamId: external?.team_id ?? null,
        mappedName: external?.name ?? null,
        exactNameMatches: named?.n ?? 0,
        exactNameWithCountry: named?.with_country ?? 0,
        exactNameTeamId: named?.n === 1 ? named.team_id : null,
        exactNameIso2: named?.n === 1 ? named.iso2 : null,
      };
    });
    console.log(JSON.stringify({
      ok: true,
      writes: false,
      match575317: match ? { home: match.homeTeam, away: match.awayTeam } : null,
      unresolved: rows.filter((row) => row.mappedTeamId == null),
      mapped: rows.filter((row) => row.mappedTeamId != null).length,
    }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "read failed";
  console.log(JSON.stringify({ ok: false, reason: message }));
  process.exit(1);
});
