/**
 * Read-only Phase 6.4D.3A baseline and capacity preflight.
 * No production football writes and no restore database creation.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { dedupeInventory, projectCapacity } from "../src/lib/infrastructure/capacity";
import { evaluateNeonConsoleGate } from "../src/lib/football/copa-edition";
import { assertBackupsBucketPrivate, headBackupObject } from "../src/lib/storage/backup-upload";
import { assertPhase64d3aApproval, assertPhase64d3aNotAuthorized } from "./phase64d3a/approvals";
import { ANCHORS, BACKUP, BASELINE, MAX_RESTORE_SQL_BYTES, MAX_TEST_SQL_BYTES, PRIMARY_GROWTH_BYTES } from "./phase64d3a/scope";

const OPS = join(process.cwd(), "docs", "ops");

async function listDatabases(sql: postgres.Sql, endpoint: string) {
  const rows = await sql<{ name: string; bytes: string }[]>`
    select datname::text as name, pg_database_size(datname)::bigint as bytes
    from pg_database
    order by datname
  `;
  return rows.map((row) => ({ endpoint, name: row.name, bytes: Number(row.bytes) }));
}

async function main() {
  const api = assertPhase64d3aApproval("api");
  const restore = assertPhase64d3aApproval("restore");
  const blocked = assertPhase64d3aNotAuthorized();
  const restoreUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim();
  const testPooledUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!restoreUrl || !testPooledUrl) throw new Error("restore or pooled TEST url missing");
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  const pooledHost = parseEndpointIdentity(testPooledUrl).hostFingerprint;
  const restoreHost = parseEndpointIdentity(restoreUrl).hostFingerprint;
  if ([primaryHost, testHost, pooledHost, restoreHost].some((host) => host.includes("dark-tooth"))) {
    throw new Error("obsolete endpoint");
  }
  if (!primaryHost.includes("blue-frog") || !testHost.includes("holy-rice") || !restoreHost.includes("tiny-waterfall")) {
    throw new Error("unexpected database endpoint");
  }
  assertBackupsBucketPrivate();
  const { primary, test } = openPrimaryAndTestTargets();
  const restoreSql = postgres(restoreUrl, { max: 1, idle_timeout: 20, connect_timeout: 60, onnotice: () => undefined });
  const pooled = postgres(testPooledUrl, { max: 1, idle_timeout: 5, connect_timeout: 60, onnotice: () => undefined });
  try {
    const testDirect = await test.sql`select current_database() as db`;
    const pooledDb = await pooled`select current_database() as db`;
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
        (select count(*)::int from information_schema.tables
          where table_schema in ('app','core','matches','statistics','history','ingestion','system')
            and table_type = 'BASE TABLE') as application_tables,
        (select count(*)::int from information_schema.table_constraints
          where constraint_type = 'FOREIGN KEY'
            and table_schema in ('app','core','matches','statistics','history','ingestion','system')) as foreign_keys,
        (select pg_database_size(current_database())::bigint) as database_bytes,
        (select count(*)::int from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug = 'uefa-champions-league') as champions_league,
        (select count(*)::int from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug in ('fifa-world-cup', 'uefa-european-championship')) as international,
        (select count(*)::int from ingestion.external_entity_ids
          where external_id like 'openfootball:copa-america:2021:%') as copa_2021,
        (select count(*)::int from ingestion.external_entity_ids
          where external_id like 'openfootball:copa-america:2024:%') as copa_2024,
        (select co.iso2 from core.competitions c
          join core.entity_registry e on e.id = c.entity_id
          join core.countries co on co.id = c.country_id
          where e.canonical_key = 'competition:de:league:male:bundesliga') as german_bundesliga,
        (select co.iso2 from core.competitions c
          join core.entity_registry e on e.id = c.entity_id
          join core.countries co on co.id = c.country_id
          where e.canonical_key = 'competition:at:league:male:austrian-bundesliga') as austrian_bundesliga
    `;
    const digests = await primary.sql`
      select
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as clubs,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'national') as national_teams,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.coaches) as coaches,
        (select encode(sha256(convert_to(coalesce(string_agg(match_id::text || ':' || coalesce(home_score_ft::text,'') || ':' || coalesce(away_score_ft::text,'') || ':' || coalesce(home_score_et::text,'') || ':' || coalesce(home_score_pen::text,''), ',' order by match_id), ''), 'UTF8')), 'hex') from matches.match_scores) as scores
    `;
    const anchors = await primary.sql`
      select
        (select count(*)::int from core.teams where id = ${ANCHORS.alHilal}::uuid) as al_hilal,
        (select count(*)::int from core.teams where id = ${ANCHORS.alAhli}::uuid) as al_ahli,
        (select status from ingestion.data_conflicts where id = ${ANCHORS.saudiConflict}::uuid) as saudi_status,
        (select status from ingestion.data_conflicts where id = ${ANCHORS.stadiumConflict}::uuid) as stadium_status
    `;
    const actual = counts[0] as Record<string, number | string | null>;
    const expected: Record<string, number> = {
      countries: BASELINE.countries,
      regions: BASELINE.regions,
      competitions: BASELINE.competitions,
      active_competitions: BASELINE.activeCompetitions,
      core_seasons: BASELINE.coreSeasons,
      competition_seasons: BASELINE.competitionSeasons,
      clubs: BASELINE.clubs,
      club_profiles: BASELINE.clubProfiles,
      national_teams: BASELINE.nationalTeams,
      national_profiles: BASELINE.nationalProfiles,
      stadiums: BASELINE.stadiums,
      participants: BASELINE.participants,
      matches: BASELINE.matches,
      scored: BASELINE.fullTimeScores,
      without_regulation: BASELINE.fixturesWithoutRegulation,
      extra_time: BASELINE.extraTime,
      shootouts: BASELINE.shootouts,
      players: BASELINE.players,
      coaches: BASELINE.coaches,
      positions: BASELINE.positions,
      player_nationalities: BASELINE.playerNationalities,
      coach_nationalities: BASELINE.coachNationalities,
      memberships: BASELINE.memberships,
      appointments: BASELINE.appointments,
      application_tables: BASELINE.applicationTables,
      foreign_keys: BASELINE.foreignKeys,
      champions_league: BASELINE.championsLeagueMatches,
      international: BASELINE.internationalFixtures,
      copa_2021: BASELINE.copa2021,
      copa_2024: BASELINE.copa2024,
    };
    const diffs = Object.entries(expected).filter(([key, value]) => Number(actual[key]) !== value).map(([key]) => key);
    const [primaryDbs, testDbs, restoreDbs] = await Promise.all([
      listDatabases(primary.sql, "primary"),
      listDatabases(test.sql, "test"),
      listDatabases(restoreSql, "restore"),
    ]);
    const inventory = dedupeInventory([...primaryDbs, ...testDbs, ...restoreDbs]);
    const projection = projectCapacity({
      inventoryBytes: inventory.totalBytes,
      authorizedGrowthBytes: PRIMARY_GROWTH_BYTES + MAX_TEST_SQL_BYTES,
      projectedRestoreBytes: MAX_RESTORE_SQL_BYTES,
    });
    const consoleEvidence = JSON.parse(await (await import("node:fs/promises")).readFile(join(OPS, "phase64d2c2r-infrastructure-evidence.json"), "utf8")) as {
      capturedAt: string;
      observed: {
        plan: string;
        monthlySubscriptionUsd: number;
        storageAllowance: string;
        computeAllowanceHours: number;
        branchAllowance: number;
        branchCount: number;
        branches: Array<{ name: string; computeHours: number; expiration?: string; displayedStorage?: string | null }>;
      };
      calculated: { displayedBranchComputeHours: number; estimatedRemainingComputeHours: number };
      unavailable: string[];
    };
    const branchCompute = Object.fromEntries(consoleEvidence.observed.branches.map((row) => [row.name, row.computeHours]));
    const consoleGate = evaluateNeonConsoleGate({
      planName: consoleEvidence.observed.plan,
      monthlyUsd: consoleEvidence.observed.monthlySubscriptionUsd,
      storageAllowance: consoleEvidence.observed.storageAllowance,
      computeLimitHours: consoleEvidence.observed.computeAllowanceHours,
      branchLimit: consoleEvidence.observed.branchAllowance,
      branchCount: consoleEvidence.observed.branchCount,
      productionComputeHours: branchCompute.production,
      testComputeHours: branchCompute["phase3-migration-test"],
      restoreComputeHours: branchCompute["phase53-restore-verify"],
      stressedReserveBytes: projection.stressedReserveBytes,
    });
    const sameDay = consoleEvidence.capturedAt === "2026-12-03";
    const head = await headBackupObject(BACKUP.objectKey);
    const headOk = head.ContentLength === BACKUP.bytes;
    const targetsIsolated = String(testDirect[0]?.db) === "neondb"
      && String(pooledDb[0]?.db) === "neondb"
      && pooledHost.replace("-pooler", "") === testHost;
    const restoreNameTaken = restoreDbs.some((row) => row.name === "football_hub_phase64d2c2_copa_america_restore");
    const createRestoreDatabase = diffs.length === 0
      && targetsIsolated
      && consoleGate.ok
      && sameDay
      && projection.accepted
      && headOk
      && !restoreNameTaken
      && Number(anchors[0]?.al_hilal) === 1
      && Number(anchors[0]?.al_ahli) === 1
      && String(anchors[0]?.saudi_status) === "resolved"
      && String(anchors[0]?.stadium_status) === "open"
      && actual.german_bundesliga === "DE"
      && actual.austrian_bundesliga === "AT";
    const evidence = {
      phase: "6.4d.3a",
      at: new Date().toISOString(),
      approvals: { api: api.expected, restore: restore.expected, ...blocked },
      productionFootballWrites: 0,
      targets: {
        primaryHost,
        testHost,
        pooledHost,
        restoreHost,
        testDirect: String(testDirect[0]?.db),
        testPooled: String(pooledDb[0]?.db),
        obsoleteRejected: "ep-dark-tooth-bi64z5tf",
      },
      baseline: {
        countsMatch: diffs.length === 0,
        diffs,
        counts: actual,
        externalIds: Number(actual.external_ids),
        provenance: Number(actual.provenance),
        primarySqlBytes: Number(actual.database_bytes),
        primarySqlReference: BASELINE.primarySqlBytes,
        testSqlBytes: testDbs.find((row) => row.name === "neondb")?.bytes ?? null,
        testSqlReference: BASELINE.testSqlBytes,
        uuidDigests: digests[0],
        anchors: anchors[0],
        germanBundesliga: actual.german_bundesliga,
        austrianBundesliga: actual.austrian_bundesliga,
      },
      inventoryBytes: inventory.totalBytes,
      databases: inventory.unique,
      projection,
      authorizedTestGrowthBytes: MAX_TEST_SQL_BYTES,
      projectedRestoreBytes: MAX_RESTORE_SQL_BYTES,
      primaryGrowthBytes: PRIMARY_GROWTH_BYTES,
      formula: "projected = current inventory + 5 MiB TEST growth + 75 MiB restore projection; stressed = ceil(projected * 1.5); limit = 1000000000",
      sqlIsNotBillableStorage: true,
      console: {
        source: "docs/ops/phase64d2c2r-infrastructure-evidence.json",
        capturedAt: consoleEvidence.capturedAt,
        freshForThisPhase: sameDay && consoleGate.ok,
        liveMeasurement: false,
        observedComputeHours: consoleGate.computeHours,
        estimatedRemainingComputeHours: consoleGate.estimatedRemainingComputeHours,
        unavailable: consoleEvidence.unavailable,
        productionBranchStorageIsNotProjectWide: true,
      },
      backupHead: { bytes: head.ContentLength ?? null, matchesExpectedSize: headOk, fullChecksumVerified: false },
      createRestoreDatabase,
      gates: { targets: targetsIsolated, baseline: diffs.length === 0, capacity: projection.accepted, console: consoleGate.ok && sameDay },
    };
    await writeFile(join(OPS, "phase64d3a-capacity-evidence.json"), JSON.stringify(evidence, null, 2));
    await writeFile(join(OPS, "phase64d3a-preparation-evidence.json"), JSON.stringify({
      phase: "6.4d.3a",
      at: evidence.at,
      productionFootballWrites: 0,
      approvals: evidence.approvals,
      baselineMatches: diffs.length === 0,
      createRestoreDatabase,
    }, null, 2));
    console.log(JSON.stringify({
      countsMatch: diffs.length === 0,
      diffs,
      externalIds: Number(actual.external_ids),
      provenance: Number(actual.provenance),
      inventoryBytes: inventory.totalBytes,
      projectedBytes: projection.projectedBytes,
      stressedBytes: projection.stressedBytes,
      stressedReserveBytes: projection.stressedReserveBytes,
      createRestoreDatabase,
      primarySqlBytes: Number(actual.database_bytes),
      testSqlBytes: evidence.baseline.testSqlBytes,
    }));
    if (!createRestoreDatabase) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
    await restoreSql.end({ timeout: 5 });
    await pooled.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
