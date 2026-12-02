/**
 * Replay existing Premier League 2024-25 fixtures on TEST.
 * Uses durable TEST rows (clone of production football set). No live HTTP.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { bulkPersistMatches, type BulkMatchInput } from "../src/lib/ingestion/persistence/bulk-match-persist";

async function main() {
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const before = await test.sql`
      select
        count(*)::int as matches,
        (select count(*)::int from matches.match_scores
          where home_score_ft is not null and away_score_ft is not null) as scores,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.external_entity_ids where entity_kind = 'match') as match_maps
      from matches.matches
    `;
    const rows = await test.sql`
      select
        m.id::text as id,
        m.competition_season_id::text as season_id,
        m.home_team_id::text as home_id,
        m.away_team_id::text as away_id,
        m.status,
        m.kickoff_at::text as kickoff_at,
        m.kickoff_precision,
        s.home_score_ft as hft,
        s.away_score_ft as aft,
        e.provider_code,
        e.external_id
      from matches.matches m
      join core.competition_seasons cs on cs.id = m.competition_season_id
      join core.competitions c on c.id = cs.competition_id
      join core.seasons se on se.id = cs.season_id
      left join matches.match_scores s on s.match_id = m.id
      left join core.entity_registry er on er.metadata->>'matchId' = m.id::text
      left join ingestion.external_entity_ids e
        on e.canonical_entity_id = er.id and e.entity_kind = 'match'
      where c.slug = 'premier-league'
        and (se.label in ('2024-25', '2024/25') or se.start_year = 2024)
      order by m.kickoff_at, m.id
    `;
    const input: BulkMatchInput[] = rows.map((r) => ({
      competitionSeasonId: String(r.season_id),
      homeTeamId: String(r.home_id),
      awayTeamId: String(r.away_id),
      status: String(r.status),
      kickoffAt: r.kickoff_at ? String(r.kickoff_at) : null,
      kickoffPrecision: (String(r.kickoff_precision || "date") as "date" | "exact" | "unknown"),
      homeScoreFt: r.hft == null ? null : Number(r.hft),
      awayScoreFt: r.aft == null ? null : Number(r.aft),
      providerCode: r.provider_code ? String(r.provider_code) : null,
      externalId: r.external_id ? String(r.external_id) : null,
    }));
    const uuids = rows.map((r) => String(r.id));
    const result = await bulkPersistMatches({
      sql: test.sql,
      rows: input,
      chunkSize: 100,
      phaseLabel: "6.4a-pl-replay",
    });
    const after = await test.sql`
      select
        count(*)::int as matches,
        (select count(*)::int from matches.match_scores
          where home_score_ft is not null and away_score_ft is not null) as scores,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.external_entity_ids where entity_kind = 'match') as match_maps
      from matches.matches
    `;
    const dateOnly = rows.filter((r) => String(r.kickoff_precision) === "date").length;
    const evidence = {
      phase: "6.4a-r",
      target: "test",
      liveHttp: 0,
      source: "durable TEST clone of imported PL 2024-25 rows",
      examined: input.length,
      uuidsBefore: uuids.length,
      uuidsPreserved:
        result.matchIds.filter((id, i) => id && id === uuids[i]).length === uuids.length ||
        result.unchanged === input.length,
      result: {
        inserted: result.inserted,
        unchanged: result.unchanged,
        failed: result.failed,
        deferred: result.deferred.length,
        sqlRoundTrips: result.sqlRoundTrips,
        elapsedMs: result.elapsedMs,
      },
      countsBefore: before[0],
      countsAfter: after[0],
      provenanceGrowth:
        Number(after[0]?.provenance) - Number(before[0]?.provenance),
      matchMapGrowth: Number(after[0]?.match_maps) - Number(before[0]?.match_maps),
      dateOnly,
      exactKickoff: rows.filter((r) => String(r.kickoff_precision) === "exact").length,
      primaryUntouched: true,
      ok:
        input.length === 380 &&
        result.inserted === 0 &&
        result.unchanged === 380 &&
        Number(after[0]?.matches) === Number(before[0]?.matches) &&
        Number(after[0]?.scores) === Number(before[0]?.scores),
    };
    await mkdir(join(process.cwd(), "docs/ops"), { recursive: true });
    await writeFile(
      join(process.cwd(), "docs/ops/phase64a-pl-replay.json"),
      JSON.stringify(evidence, null, 2),
    );
    console.log(JSON.stringify(evidence, null, 2));
    if (!evidence.ok) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
