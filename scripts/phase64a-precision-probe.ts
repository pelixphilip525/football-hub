import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";

async function main() {
  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: process.env.DATABASE_URL!.trim(),
    directUrl: process.env.DATABASE_DIRECT_URL!.trim(),
  });
  try {
    const dist = await primary.sql`
      select kickoff_precision, count(*)::int as n,
             count(*) filter (where kickoff_at::time = time '00:00:00')::int as midnight_utc
      from matches.matches
      group by 1
      order by 1
    `;
    const sample = await primary.sql`
      select m.id::text, m.kickoff_at::text, m.kickoff_precision,
             e.provider_code, e.external_id
      from matches.matches m
      join core.entity_registry er on er.metadata->>'matchId' = m.id::text
      left join ingestion.external_entity_ids e
        on e.canonical_entity_id = er.id and e.entity_kind = 'match'
      order by m.kickoff_at
      limit 5
    `;
    const maps = await primary.sql`
      select provider_code, count(*)::int as n
      from ingestion.external_entity_ids
      where entity_kind = 'match'
      group by 1
    `;
    const comps = await primary.sql`
      select c.slug, c.name, co.iso2, cs.id::text as season_id, s.label
      from core.competitions c
      join core.countries co on co.id = c.country_id
      left join core.competition_seasons cs on cs.competition_id = c.id
      left join core.seasons s on s.id = cs.season_id
      where c.is_archived = false
      order by c.slug, s.label
    `;
    const evidence = {
      phase: "6.4a-r2",
      hostFingerprint: parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint,
      precisionDistribution: dist,
      sample,
      matchMappings: maps,
      competitions: comps,
    };
    await mkdir(join(process.cwd(), "docs/ops"), { recursive: true });
    await writeFile(
      join(process.cwd(), "docs/ops/phase64a-kickoff-precision-evidence.json"),
      JSON.stringify(evidence, null, 2),
    );
    console.log(JSON.stringify(evidence, null, 2));
  } finally {
    await primary.end();
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
