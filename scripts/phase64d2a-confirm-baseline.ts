import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { EXPECTED_BASELINE } from "./phase64d2a/scope";

async function main() {
  const capacity = JSON.parse(await readFile(join(process.cwd(), "docs", "ops", "phase64d2a-capacity-evidence.json"), "utf8")) as {
    uuidDigests: { matches: string; clubs: string };
  };
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const counts = await primary.sql`
      select
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.regions) as regions,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
        (select count(*)::int from core.seasons) as core_seasons,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.teams where team_kind = 'club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.player_positions) as positions,
        (select count(*)::int from core.player_nationalities) as player_nationalities,
        (select count(*)::int from core.coach_nationalities) as coach_nationalities,
        (select count(*)::int from core.player_season_memberships) as memberships,
        (select count(*)::int from core.coach_appointments) as appointments,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
        (select count(*)::int from ingestion.data_conflicts where status = 'resolved') as resolved_conflicts,
        (select count(*)::int from information_schema.tables
          where table_schema in ('app','core','matches','statistics','history','ingestion','system')
            and table_type = 'BASE TABLE') as application_tables,
        (select pg_database_size(current_database())::bigint) as database_bytes
    `;
    const actual = counts[0] as Record<string, number>;
    const expected: Record<string, number> = {
      countries: EXPECTED_BASELINE.countries,
      regions: EXPECTED_BASELINE.regions,
      competitions: EXPECTED_BASELINE.competitions,
      active_competitions: EXPECTED_BASELINE.activeCompetitions,
      core_seasons: EXPECTED_BASELINE.coreSeasons,
      competition_seasons: EXPECTED_BASELINE.competitionSeasons,
      clubs: EXPECTED_BASELINE.clubs,
      profiles: EXPECTED_BASELINE.profiles,
      stadiums: EXPECTED_BASELINE.stadiums,
      participants: EXPECTED_BASELINE.participants,
      matches: EXPECTED_BASELINE.matches,
      scored: EXPECTED_BASELINE.fullTimeScores,
      players: EXPECTED_BASELINE.players,
      coaches: EXPECTED_BASELINE.coaches,
      positions: EXPECTED_BASELINE.playerPositions,
      player_nationalities: EXPECTED_BASELINE.playerNationalities,
      coach_nationalities: EXPECTED_BASELINE.coachNationalities,
      memberships: EXPECTED_BASELINE.playerMemberships,
      appointments: EXPECTED_BASELINE.coachAppointments,
      external_ids: EXPECTED_BASELINE.externalIds,
      provenance: EXPECTED_BASELINE.provenance,
      open_conflicts: EXPECTED_BASELINE.openConflicts,
      resolved_conflicts: EXPECTED_BASELINE.resolvedConflicts,
      application_tables: EXPECTED_BASELINE.applicationTables,
    };
    const diffs = Object.entries(expected).filter(([key, value]) => Number(actual[key]) !== value);
    const byteDrift = Number(actual.database_bytes) - EXPECTED_BASELINE.databaseBytes;
    const digests = await primary.sql`
      select
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as clubs
    `;
    const digest = digests[0] as { matches: string; clubs: string };
    const digestMatch = digest.matches === capacity.uuidDigests.matches && digest.clubs === capacity.uuidDigests.clubs;
    const testBytes = Number((await test.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
    console.log(JSON.stringify({ ok: diffs.length === 0 && digestMatch && Math.abs(byteDrift) <= 1_048_576, diffs, byteDrift, digestMatch, testSqlBytes: testBytes }));
    if (diffs.length > 0 || !digestMatch || Math.abs(byteDrift) > 1_048_576) process.exit(1);
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
