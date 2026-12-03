/**
 * Read-only Phase 6.4D.2C.2 preflight.
 * Fresh Neon Console evidence is required before production football writes.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { dedupeInventory, projectCapacity } from "../src/lib/infrastructure/capacity";
import { evaluateNeonConsoleGate, productionImportAllowed } from "../src/lib/football/copa-edition";
import { assertBackupsBucketPrivate, headBackupObject } from "../src/lib/storage/backup-upload";
import { assertAllPhase64d2c2Approvals } from "./phase64d2c2/approvals";
import {
  CONSOLE_REQUIRED,
  EXPECTED,
  MAX_PRIMARY_SQL_BYTES,
  MAX_TEST_SQL_BYTES,
  MIGRATION_HASHES,
  PRIOR_BACKUP,
  RETAINED_2021,
  TEST_SQL_AT_PHASE_START,
} from "./phase64d2c2/scope";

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
  const approvals = assertAllPhase64d2c2Approvals();
  const restoreUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim();
  const testPooledUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!restoreUrl || !testPooledUrl) throw new Error("restore or pooled TEST url missing");
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  const restoreHost = parseEndpointIdentity(restoreUrl).hostFingerprint;
  if ([primaryHost, testHost, restoreHost].some((host) => host.includes("dark-tooth"))) throw new Error("obsolete endpoint");
  if (!primaryHost.includes("blue-frog") || !testHost.includes("holy-rice") || !restoreHost.includes("tiny-waterfall")) {
    throw new Error("unexpected database endpoint");
  }
  assertBackupsBucketPrivate();
  const { primary, test } = openPrimaryAndTestTargets();
  const restore = postgres(restoreUrl, { max: 1, idle_timeout: 20, connect_timeout: 45, onnotice: () => undefined });
  const pooled = postgres(testPooledUrl, { max: 1, idle_timeout: 5, connect_timeout: 45, onnotice: () => undefined });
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
        (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
        (select count(*)::int from ingestion.data_conflicts where status = 'resolved') as resolved_conflicts,
        (select count(*)::int from information_schema.tables
          where table_schema in ('app','core','matches','statistics','history','ingestion','system')
            and table_type = 'BASE TABLE') as application_tables,
        (select pg_database_size(current_database())::bigint) as database_bytes,
        (select count(*)::int from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug = 'uefa-champions-league') as champions_league,
        (select count(*)::int from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug in ('fifa-world-cup', 'uefa-european-championship')) as international
    `;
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
      champions_league: EXPECTED.championsLeagueMatches,
      international: EXPECTED.internationalFixtures,
    };
    const diffs = Object.entries(expected)
      .filter(([key, value]) => Number(actual[key]) !== value)
      .map(([key, value]) => ({ field: key, expected: value, actual: Number(actual[key]) }));
    const digests = await primary.sql`
      select
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as clubs,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'national') as national_teams,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.coaches) as coaches
    `;
    const [primaryDbs, testDbs, restoreDbs] = await Promise.all([
      listDatabases(primary.sql, "primary"),
      listDatabases(test.sql, "test"),
      listDatabases(restore, "restore"),
    ]);
    const inventory = dedupeInventory([...primaryDbs, ...testDbs, ...restoreDbs]);
    const testSqlBytes = testDbs.find((row) => row.name === "neondb")?.bytes ?? 0;
    const consumedTestBytes = Math.max(0, testSqlBytes - TEST_SQL_AT_PHASE_START);
    const remainingTestBytes = Math.max(0, MAX_TEST_SQL_BYTES - consumedTestBytes);
    const remainingPrimaryBytes = MAX_PRIMARY_SQL_BYTES;
    const projection = projectCapacity({
      inventoryBytes: inventory.totalBytes,
      authorizedGrowthBytes: remainingPrimaryBytes + remainingTestBytes,
      projectedRestoreBytes: 0,
    });
    const consoleEvidence = JSON.parse(await readFile(join(OPS, "phase64d2c2r-infrastructure-evidence.json"), "utf8")) as {
      observed: {
        plan: string;
        monthlySubscriptionUsd: number;
        storageAllowance: string;
        computeAllowanceHours: number;
        branchAllowance: number;
        branchCount: number;
        branches: Array<{ name: string; computeHours: number }>;
      };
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
    const prior = JSON.parse(await readFile(join(OPS, "phase64d2c1r-restore-evidence.json"), "utf8")) as {
      backupRecoverable?: boolean;
      checksumSha256?: string;
      byteSize?: number;
      database?: string;
      restoreSqlBytes?: number;
      counts?: Record<string, number>;
      migrationHashes?: string[];
      previousVerifiedRestorePreserved?: string;
    };
    const restoreNames = restoreDbs.map((row) => row.name);
    const head = await headBackupObject(PRIOR_BACKUP.objectKey);
    const backupOk = prior.backupRecoverable === true
      && prior.checksumSha256 === PRIOR_BACKUP.sha256
      && prior.byteSize === PRIOR_BACKUP.bytes
      && prior.database === PRIOR_BACKUP.database
      && prior.restoreSqlBytes === PRIOR_BACKUP.sqlBytes
      && prior.counts?.application_tables === 78
      && prior.counts?.matches === EXPECTED.matches
      && prior.counts?.scored === EXPECTED.fullTimeScores
      && prior.counts?.clubs === EXPECTED.clubs
      && prior.counts?.national_teams === EXPECTED.nationalTeams
      && prior.migrationHashes?.length === MIGRATION_HASHES.length
      && MIGRATION_HASHES.every((hash, index) => prior.migrationHashes?.[index] === hash)
      && restoreNames.includes(PRIOR_BACKUP.database)
      && restoreNames.includes(PRIOR_BACKUP.previousReference)
      && head.ContentLength === PRIOR_BACKUP.bytes;
    const retained2021 = createHash("sha256").update(await readFile(join(process.cwd(), RETAINED_2021.relativePath))).digest("hex");
    const retrieved2024 = createHash("sha256").update(await readFile(join(process.cwd(), ".tmp/phase64d2c2/copa-america-2024--usa_copa.txt"))).digest("hex");
    const rehearsalRows = await test.sql<{
      fixtures_2021: number;
      fixtures_2024: number;
      regulation_2021: number;
      regulation_2024: number;
      extra_time_2021: number;
      extra_time_2024: number;
      shootouts_2021: number;
      shootouts_2024: number;
      new_codes: number;
      checkpoints: number;
    }[]>`
      select
        (select count(*)::int from ingestion.external_entity_ids where provider_code = 'openfootball' and external_id like 'openfootball:copa-america:2021:%') as fixtures_2021,
        (select count(*)::int from ingestion.external_entity_ids where provider_code = 'openfootball' and external_id like 'openfootball:copa-america:2024:%') as fixtures_2024,
        (select count(distinct s.match_id)::int from ingestion.external_entity_ids e join ingestion.source_provenance p on p.canonical_entity_id = e.canonical_entity_id and p.record_kind = 'match' join matches.match_scores s on s.match_id = p.record_id::uuid where e.external_id like 'openfootball:copa-america:2021:%' and s.home_score_ft is not null) as regulation_2021,
        (select count(distinct s.match_id)::int from ingestion.external_entity_ids e join ingestion.source_provenance p on p.canonical_entity_id = e.canonical_entity_id and p.record_kind = 'match' join matches.match_scores s on s.match_id = p.record_id::uuid where e.external_id like 'openfootball:copa-america:2024:%' and s.home_score_ft is not null) as regulation_2024,
        (select count(distinct s.match_id)::int from ingestion.external_entity_ids e join ingestion.source_provenance p on p.canonical_entity_id = e.canonical_entity_id and p.record_kind = 'match' join matches.match_scores s on s.match_id = p.record_id::uuid where e.external_id like 'openfootball:copa-america:2021:%' and s.home_score_et is not null) as extra_time_2021,
        (select count(distinct s.match_id)::int from ingestion.external_entity_ids e join ingestion.source_provenance p on p.canonical_entity_id = e.canonical_entity_id and p.record_kind = 'match' join matches.match_scores s on s.match_id = p.record_id::uuid where e.external_id like 'openfootball:copa-america:2024:%' and s.home_score_et is not null) as extra_time_2024,
        (select count(distinct s.match_id)::int from ingestion.external_entity_ids e join ingestion.source_provenance p on p.canonical_entity_id = e.canonical_entity_id and p.record_kind = 'match' join matches.match_scores s on s.match_id = p.record_id::uuid where e.external_id like 'openfootball:copa-america:2021:%' and s.home_score_pen is not null) as shootouts_2021,
        (select count(distinct s.match_id)::int from ingestion.external_entity_ids e join ingestion.source_provenance p on p.canonical_entity_id = e.canonical_entity_id and p.record_kind = 'match' join matches.match_scores s on s.match_id = p.record_id::uuid where e.external_id like 'openfootball:copa-america:2024:%' and s.home_score_pen is not null) as shootouts_2024,
        (select count(*)::int from core.national_team_profiles where fifa_code in ('BOL', 'PAR', 'VEN', 'JAM')) as new_codes,
        (select count(*)::int from ingestion.sync_checkpoints where provider = 'openfootball' and workload in ('phase64d2c2_copa_america_2021', 'phase64d2c2_copa_america_2024') and status = 'completed') as checkpoints
    `;
    const rehearsal = rehearsalRows[0];
    const rehearsalOk = retained2021 === RETAINED_2021.sha256
      && retrieved2024 === "fe63e5ef5b0390cb15654c5020866d0747c751b9b98ffb477debcce0a3575cdc"
      && Number(rehearsal?.fixtures_2021) === 28
      && Number(rehearsal?.fixtures_2024) === 32
      && Number(rehearsal?.regulation_2021) === 28
      && Number(rehearsal?.regulation_2024) === 32
      && Number(rehearsal?.extra_time_2021) === 0
      && Number(rehearsal?.extra_time_2024) === 1
      && Number(rehearsal?.shootouts_2021) === 3
      && Number(rehearsal?.shootouts_2024) === 4
      && Number(rehearsal?.new_codes) === 4
      && Number(rehearsal?.checkpoints) === 2;
    const consoleFresh = consoleGate.ok;
    const targetsIsolated = String(testDirect[0]?.db) === "neondb" && String(pooledDb[0]?.db) === "neondb";
    const evidence = {
      phase: "6.4d.2c.2",
      at: new Date().toISOString(),
      approvals,
      targets: { primaryHost, testHost, restoreHost, testDirect: String(testDirect[0]?.db), testPooled: String(pooledDb[0]?.db) },
      baseline: {
        countsMatch: diffs.length === 0,
        diffs,
        primarySqlBytes: Number(actual.database_bytes),
        uuidDigests: digests[0],
      },
      inventoryBytes: inventory.totalBytes,
      projection,
      remainingPrimaryBytes,
      consumedTestBytes,
      remainingTestBytes,
      rehearsal: { ok: rehearsalOk, retained2021, retrieved2024, counts: rehearsal },
      formula: "projected = current inventory + remaining primary allowance + remaining TEST allowance; consumed TEST growth is not added again; stressed = ceil(projected * 1.5); limit = 1000000000; no new restore",
      sqlIsNotBillableStorage: true,
      console: {
        freshReading: consoleFresh,
        observedComputeHours: consoleGate.computeHours,
        estimatedRemainingComputeHours: consoleGate.estimatedRemainingComputeHours,
        unavailable: consoleGate.unavailable,
        historicalPlanNotCurrent: { name: "Free", monthlyUsd: 0, storage: "1 decimal GB", computeHours: 100, branches: 10, autoscaling: "0.25-2 CU" },
        requiredValues: CONSOLE_REQUIRED,
      },
      existingBackup: {
        ...PRIOR_BACKUP,
        evidenceRecoverable: prior.backupRecoverable === true,
        headBytes: head.ContentLength ?? null,
        private: true,
        restoredAgain: false,
        previousReferencePresent: restoreNames.includes(PRIOR_BACKUP.previousReference),
      },
      gates: {
        A: targetsIsolated,
        B: backupOk,
        F_sql: projection.accepted,
        F_console: consoleFresh,
        F: productionImportAllowed({
          targetsIsolated,
          backupRecoverable: backupOk,
          capacityAccepted: projection.accepted,
          consoleFresh,
          datasetsAccepted: false,
          testRehearsalPassed: false,
          qualityPassed: false,
        }),
      },
      productionFootballWrites: "not_written_by_preflight",
    };
    await writeFile(join(OPS, "phase64d2c2-capacity-evidence.json"), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify({
      countsMatch: diffs.length === 0,
      diffs,
      inventoryBytes: inventory.totalBytes,
      projectedBytes: projection.projectedBytes,
      stressedBytes: projection.stressedBytes,
      stressedReserveBytes: projection.stressedReserveBytes,
      backupOk,
      consoleFresh,
      rehearsalOk,
      productionWritesAllowed: evidence.gates.F,
    }));
    if (diffs.length > 0 || !targetsIsolated || !backupOk || !rehearsalOk) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
    await restore.end({ timeout: 5 });
    await pooled.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
