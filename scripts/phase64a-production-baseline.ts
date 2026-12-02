/**
 * Read-only production count verification. Never logs URLs or passwords.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { withReadRetry } from "../src/lib/ingestion/resume";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { EXPECTED_BASELINE } from "./phase64a/scope";

const COUNT_SQL = `
  select
    (select count(*)::int from core.countries) as countries,
    (select count(*)::int from core.regions) as regions,
    (select count(*)::int from core.competitions) as competitions,
    (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
    (select count(*)::int from core.competition_seasons) as competition_seasons,
    (select count(*)::int from core.teams where team_kind = 'club') as clubs,
    (select count(*)::int from core.club_profiles) as profiles,
    (select count(*)::int from core.teams t
      where t.team_kind = 'club'
        and not exists (select 1 from core.club_profiles p where p.team_id = t.id)
    ) as missing_profiles,
    (select count(*)::int from core.stadiums) as stadiums,
    (select count(*)::int from core.competition_participants) as participants,
    (select count(*)::int from matches.matches) as matches,
    (select count(*)::int from matches.match_scores
      where home_score_ft is not null and away_score_ft is not null) as scored,
    (select count(*)::int from core.players) as players,
    (select count(*)::int from core.coaches) as coaches,
    (select count(*)::int from core.player_positions) as player_positions,
    (select count(*)::int from core.player_season_memberships) as player_memberships,
    (select count(*)::int from core.coach_appointments) as coach_appointments,
    (select count(*)::int from core.player_nationalities) as player_nationalities,
    (select count(*)::int from core.coach_nationalities) as coach_nationalities,
    (select count(*)::int from ingestion.external_entity_ids) as external_ids,
    (select count(*)::int from ingestion.source_provenance) as provenance,
    (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
    (select count(*)::int from ingestion.data_conflicts where status = 'resolved') as resolved_conflicts,
    (select count(*)::int from core.players where date_of_birth is not null) as players_with_dob,
    (select count(*)::int from information_schema.tables
      where table_schema in ('app','core','matches','statistics','history','ingestion','system')
        and table_type = 'BASE TABLE') as application_tables,
    (select pg_database_size(current_database())::bigint) as database_bytes
`;

async function main() {
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) throw new Error("primary URLs required");
  const identity = parseEndpointIdentity(direct);
  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: pooled,
    directUrl: direct,
  });
  try {
    const rows = await withReadRetry({
      reconnect: () => primary.reconnectSql(),
      run: () => primary.sql.unsafe(COUNT_SQL),
    });
    const c = rows[0]!;
    const actual = Object.fromEntries(
      Object.entries(c).map(([k, v]) => [k, Number(v)]),
    );
    const e = EXPECTED_BASELINE;
    const matchesExpected =
      actual.countries === e.countries &&
      actual.regions === e.regions &&
      actual.competitions === e.competitions &&
      actual.active_competitions === e.activeCompetitions &&
      actual.competition_seasons === e.competitionSeasons &&
      actual.clubs === e.clubs &&
      actual.profiles === e.profiles &&
      actual.missing_profiles === e.missingProfiles &&
      actual.stadiums === e.stadiums &&
      actual.participants === e.participants &&
      actual.matches === e.matches &&
      actual.scored === e.fullTimeScores &&
      actual.players === e.players &&
      actual.coaches === e.coaches &&
      actual.player_positions === e.playerPositions &&
      actual.player_memberships === e.playerMemberships &&
      actual.coach_appointments === e.coachAppointments &&
      actual.player_nationalities === e.playerNationalities &&
      actual.coach_nationalities === e.coachNationalities &&
      actual.external_ids === e.externalIds &&
      actual.provenance === e.provenance &&
      actual.open_conflicts === e.openConflicts &&
      actual.resolved_conflicts === e.resolvedConflicts &&
      actual.players_with_dob === e.playersWithDob &&
      actual.application_tables === 78;
    const evidence = {
      phase: "6.4a",
      kind: "read_only_production_baseline",
      hostFingerprint: identity.hostFingerprint,
      databaseName: identity.databaseName,
      actual,
      expected: e,
      matchesExpected,
    };
    await mkdir(join(process.cwd(), "docs/ops"), { recursive: true });
    await writeFile(
      join(process.cwd(), "docs/ops/phase64a-production-baseline.json"),
      JSON.stringify(evidence, null, 2),
    );
    console.log(JSON.stringify(evidence, null, 2));
    if (!matchesExpected) process.exit(2);
  } finally {
    await primary.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
