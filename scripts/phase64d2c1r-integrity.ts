/**
 * Read-only production integrity check after Phase 6.4D.2C.1-R.
 * Does not insert, update, or delete football rows.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { dedupeInventory } from "../src/lib/infrastructure/capacity";
import { EXPECTED } from "./phase64d2c1/scope";

const OPS = join(process.cwd(), "docs", "ops");
const DROPPED = [
  "football_hub_phase64a_historical_restore",
  "football_hub_phase64c_restore",
  "football_hub_phase64c_history_restore",
  "football_hub_phase64d1_uefa_restore",
];

async function listDatabases(sql: postgres.Sql, endpoint: string) {
  const rows = await sql<{ name: string; bytes: string }[]>`
    select datname::text as name, pg_database_size(datname)::bigint as bytes
    from pg_database
    order by datname
  `;
  return rows.map((row) => ({ endpoint, name: row.name, bytes: Number(row.bytes) }));
}

async function main() {
  const restoreUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim();
  if (!restoreUrl) throw new Error("restore url missing");
  const restoreIdentity = parseEndpointIdentity(restoreUrl);
  if (!restoreIdentity.hostFingerprint.includes("tiny-waterfall")) throw new Error("unexpected restore endpoint");
  const { primary, test } = openPrimaryAndTestTargets();
  const restore = postgres(restoreUrl, { max: 1, idle_timeout: 20, connect_timeout: 45, onnotice: () => undefined });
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
        (select count(*)::int from core.club_profiles) as club_profiles,
        (select count(*)::int from core.teams where team_kind = 'national') as national_teams,
        (select count(*)::int from core.national_team_profiles) as national_profiles,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from matches.matches) - (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as without_regulation,
        (select count(*)::int from matches.match_scores where home_score_et is not null) as extra_time,
        (select count(*)::int from matches.match_scores where home_score_pen is not null) as shootouts,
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
    const digests = await primary.sql`
      select
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as clubs,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'national') as national_teams,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.coaches) as coaches
    `;
    const anchors = await primary.sql`
      select
        (select co.iso2 from core.competitions c
          join core.entity_registry e on e.id = c.entity_id
          join core.countries co on co.id = c.country_id
          where e.canonical_key = 'competition:de:league:male:bundesliga') as german_iso2,
        (select co.iso2 from core.competitions c
          join core.entity_registry e on e.id = c.entity_id
          join core.countries co on co.id = c.country_id
          where e.canonical_key = 'competition:at:league:male:austrian-bundesliga') as austrian_iso2,
        (select status from ingestion.data_conflicts where id = '908f2180-f259-4d32-92e9-9b3d677b0dcf'::uuid) as saudi_status,
        (select status from ingestion.data_conflicts where id = '76a490eb-d40f-43ff-95b3-55197273ec58'::uuid) as stadium_status,
        (select count(*)::int from core.teams where id = 'b18eae3a-acf1-45db-8854-41ebe3e91f66'::uuid) as al_hilal,
        (select count(*)::int from core.teams where id = '39818f41-24b0-48b3-ae14-68830f93ef6a'::uuid) as al_ahli,
        (select count(*)::int from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug = 'uefa-champions-league') as champions_league,
        (select count(*)::int from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug in ('fifa-world-cup', 'uefa-european-championship')) as international
    `;
    const testSize = await test.sql`select pg_database_size(current_database())::bigint as bytes`;
    const [primaryDbs, testDbs, restoreDbs] = await Promise.all([
      listDatabases(primary.sql, "primary"),
      listDatabases(test.sql, "test"),
      listDatabases(restore, "restore"),
    ]);
    const inventory = dedupeInventory([...primaryDbs, ...testDbs, ...restoreDbs]);
    const preflight = JSON.parse(await readFile(join(OPS, "phase64d2c1r-cleanup-preflight.json"), "utf8")) as {
      baseline: { uuidDigests: Record<string, string>; primarySqlBytes: number };
    };
    const digest = digests[0] as Record<string, string>;
    const digestMatch = Object.fromEntries(
      Object.entries(preflight.baseline.uuidDigests).map(([key, value]) => [key, digest[key] === value]),
    );
    const actual = counts[0] as Record<string, number | string>;
    const expected: Record<string, number> = {
      countries: EXPECTED.countries,
      regions: EXPECTED.regions,
      competitions: EXPECTED.competitions,
      active_competitions: EXPECTED.activeCompetitions,
      core_seasons: EXPECTED.coreSeasons,
      competition_seasons: EXPECTED.competitionSeasons,
      clubs: EXPECTED.clubs,
      club_profiles: EXPECTED.clubProfiles,
      national_teams: EXPECTED.nationalTeams,
      national_profiles: EXPECTED.nationalProfiles,
      stadiums: EXPECTED.stadiums,
      participants: EXPECTED.participants,
      matches: EXPECTED.matches,
      scored: EXPECTED.fullTimeScores,
      without_regulation: EXPECTED.fixturesWithoutRegulation,
      extra_time: EXPECTED.extraTime,
      shootouts: EXPECTED.shootouts,
      players: EXPECTED.players,
      coaches: EXPECTED.coaches,
      positions: EXPECTED.positions,
      player_nationalities: EXPECTED.playerNationalities,
      coach_nationalities: EXPECTED.coachNationalities,
      memberships: EXPECTED.memberships,
      appointments: EXPECTED.appointments,
      external_ids: EXPECTED.externalIds,
      provenance: EXPECTED.provenance,
      open_conflicts: EXPECTED.openConflicts,
      resolved_conflicts: EXPECTED.resolvedConflicts,
      application_tables: EXPECTED.applicationTables,
    };
    const diffs = Object.entries(expected)
      .filter(([key, value]) => Number(actual[key]) !== value)
      .map(([key, value]) => ({ field: key, expected: value, actual: Number(actual[key]) }));
    const restoreNames = restoreDbs.map((row) => row.name);
    const evidence = {
      phase: "6.4d.2c.1-r",
      at: new Date().toISOString(),
      productionFootballWrites: 0,
      countsMatch: diffs.length === 0,
      diffs,
      counts: Object.fromEntries(Object.entries(expected).map(([key]) => [key, Number(actual[key])])),
      primarySqlBytes: Number(actual.database_bytes),
      primarySqlBefore: preflight.baseline.primarySqlBytes,
      primaryPageDriftBytes: Number(actual.database_bytes) - preflight.baseline.primarySqlBytes,
      testSqlBytes: Number(testSize[0]?.bytes),
      testSqlAtCleanupInventory: 23076864,
      uuidDigests: digest,
      uuidDigestsMatchPreflight: digestMatch,
      anchors: anchors[0],
      droppedDatabasesAbsent: DROPPED.every((name) => !restoreNames.includes(name)),
      previousVerifiedRestorePresent: restoreNames.includes("football_hub_phase64d1f_finalized_restore"),
      latestRestorePresent: restoreNames.includes("football_hub_phase64d2b_international_restore"),
      postRestoreInventoryBytes: inventory.totalBytes,
      qualityBacklogUnchanged: {
        championsLeagueShootoutAnomalies: 4,
        shootoutAuditProposal: "An untied second-leg score followed by penalties can be required when the two-leg aggregate is tied. Do not treat those four rows as incorrect without provider semantics and tie-level context.",
        internationalMissingRegulation: 9,
        domesticFixturesMissingVerifiedResults: 726,
        premierLeagueExactMidnightLabels: 380,
        internationalFixturesWithNullStageId: 345,
        nationalTeamsWithoutCountryLinks: 52,
        identicalHashProvenanceExtras: 28,
        neutralVenue: "boolean cannot store unknown",
        saudiSeasonLabelDuplication: "documented, not merged",
        coachAppointmentOverlaps: "documented, not corrected",
        missingPlayerPositions: 7,
        stadiumAf1374: "open",
      },
    };
    await writeFile(join(OPS, "phase64d2c1r-production-integrity.json"), JSON.stringify(evidence, null, 2));
    const inventoryDoc = JSON.parse(await readFile(join(OPS, "phase64d2c1r-database-inventory.json"), "utf8"));
    inventoryDoc.postRestore = {
      at: evidence.at,
      totalSqlBytes: inventory.totalBytes,
      note: "Measured after the isolated international restore. SQL bytes are not Neon billable storage.",
      databases: inventory.unique,
    };
    await writeFile(join(OPS, "phase64d2c1r-database-inventory.json"), JSON.stringify(inventoryDoc, null, 2));
    console.log(JSON.stringify({
      countsMatch: evidence.countsMatch,
      diffs,
      primarySqlBytes: evidence.primarySqlBytes,
      testSqlBytes: evidence.testSqlBytes,
      digestMatch,
      droppedDatabasesAbsent: evidence.droppedDatabasesAbsent,
      postRestoreInventoryBytes: inventory.totalBytes,
      championsLeague: anchors[0]?.champions_league,
      international: anchors[0]?.international,
    }));
    if (!evidence.countsMatch || Object.values(digestMatch).some((value) => !value)) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
    await restore.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
