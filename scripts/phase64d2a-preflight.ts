/**
 * Phase 6.4D.2A read-only baseline, target and capacity preflight.
 * Does not create a restore database and does not write football rows.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { assertAllPhase64d2aApprovals } from "./phase64d2a/approvals";
import {
  BINARY_GIB,
  DECIMAL_GB,
  EXPECTED_BASELINE,
  MAX_TEST_SQL_BYTES,
  PHASE,
} from "./phase64d2a/scope";

const OPS = join(process.cwd(), "docs", "ops");
const PAGE_DRIFT_BYTES = 1024 * 1024;

async function main() {
  const approvals = assertAllPhase64d2aApprovals();
  const { primary, test } = openPrimaryAndTestTargets();
  const restoreUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim();
  if (!restoreUrl) throw new Error("restore url missing");
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  const restoreHost = parseEndpointIdentity(restoreUrl).hostFingerprint;
  if (primaryHost.includes("dark-tooth") || testHost.includes("dark-tooth") || restoreHost.includes("dark-tooth")) {
    throw new Error("obsolete restore endpoint");
  }
  if (!primaryHost.includes("blue-frog") || !testHost.includes("holy-rice") || !restoreHost.includes("tiny-waterfall")) {
    throw new Error("unexpected database endpoint");
  }
  const restore = postgres(restoreUrl, { max: 1, idle_timeout: 20, connect_timeout: 30, onnotice: () => undefined });
  try {
    const testDirect = await test.sql`select current_database() as db`;
    const testPooled = test.sql;
    const pooledDb = await testPooled`select current_database() as db`;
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
    const actual = counts[0]!;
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
    const footballDiffs = Object.entries(expected).filter(([key, value]) => Number(actual[key as keyof typeof actual]) !== value);
    const byteDrift = Number(actual.database_bytes) - EXPECTED_BASELINE.databaseBytes;
    const digests = await primary.sql`
      select
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as clubs
    `;
    const testBytes = Number((await test.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
    const restoreRows = await restore`
      select datname, pg_database_size(datname)::bigint as bytes
      from pg_database
      where datallowconn
      order by datname
    `;
    const restoreInventory = restoreRows.map((row) => ({
      name: String(row.datname),
      sqlBytes: Number(row.bytes),
      incomplete: String(row.datname) === "football_hub_phase64b_secondary_restore",
    }));
    const restoreSum = restoreInventory.reduce((sum, row) => sum + row.sqlBytes, 0);
    const primaryBytes = Number(actual.database_bytes);
    const knownSql = primaryBytes + testBytes + restoreSum;
    const estimatedNewRestore = primaryBytes;
    const planning = knownSql + estimatedNewRestore + MAX_TEST_SQL_BYTES;
    const stress = Math.round((knownSql + estimatedNewRestore) * 1.5) + MAX_TEST_SQL_BYTES;
    const displayedCompute = 3.65;
    const estimatedAdditionalHours = Number(((225 + 380 + 439 + 82 + 167 + 180) / 3600 * 2).toFixed(3));
    const adjustedUsed = displayedCompute + estimatedAdditionalHours;
    const capacityOk =
      footballDiffs.length === 0 &&
      Math.abs(byteDrift) <= PAGE_DRIFT_BYTES &&
      String(testDirect[0]?.db) === "neondb" &&
      String(pooledDb[0]?.db) === "neondb" &&
      DECIMAL_GB - stress > 0 &&
      BINARY_GIB - planning >= 200 * 1024 * 1024 &&
      100 - adjustedUsed >= 10;
    const evidence = {
      phase: PHASE,
      at: new Date().toISOString(),
      approvals,
      productionFootballWrites: false,
      targets: {
        primaryHost,
        testHost,
        restoreHost,
        testDirect: String(testDirect[0]?.db),
        testPooled: String(pooledDb[0]?.db),
        branchNames: { test: "phase3-migration-test", restore: "phase53-restore-verify" },
      },
      baseline: { footballDiffs, byteDrift, primarySqlBytes: primaryBytes },
      uuidDigests: digests[0],
      ownerConsole: {
        plan: "Free",
        monthlyUsd: 0,
        displayedStorageLimit: "1 GB",
        decimalGbBytes: DECIMAL_GB,
        binaryGibBytes: BINARY_GIB,
        computeAllowanceHours: 100,
        branchesPreviouslyConfirmed: 3,
        branchLimit: 10,
        autoscaling: "0.25-2 CU",
        productionDisplayedStorageMb: 75.3,
        displayedComputeHours: { production: 2.85, test: 0.19, restore: 0.61, total: displayedCompute },
        note: "The owner screenshot is historical. Compute since that screenshot is estimated from recorded phase wall times at up to 2 CU. It is not a new Console reading. SQL size is not Neon billable storage.",
        estimatedAdditionalComputeHoursSinceScreenshot: estimatedAdditionalHours,
        adjustedUsedHours: Number(adjustedUsed.toFixed(3)),
        estimatedRemainingHours: Number((100 - adjustedUsed).toFixed(3)),
      },
      inventory: {
        primarySqlBytes: primaryBytes,
        testSqlBytes: testBytes,
        restoreDatabases: restoreInventory,
        restoreSqlBytes: restoreSum,
        knownSqlBytes: knownSql,
        estimatedNewRestoreBytes: estimatedNewRestore,
        projectedTestGrowthBytes: MAX_TEST_SQL_BYTES,
      },
      capacity: {
        planningBytes: planning,
        stressBytes: stress,
        unstressedReserveDecimalGb: DECIMAL_GB - planning,
        unstressedReserveBinaryGib: BINARY_GIB - planning,
        stressedReserveDecimalGb: DECIMAL_GB - stress,
        stressedReserveBinaryGib: BINARY_GIB - stress,
        sqlIsNotBillableStorage: true,
      },
      branchExpiration: {
        production: "never",
        test: "13 days on the historical owner screenshot",
        restore: "13 days on the historical owner screenshot",
        sqlCannotReadExpiration: true,
        threatensThisRun: false,
      },
      gateF: {
        ok: capacityOk,
        resume: PHASE,
        createRestoreDatabase: capacityOk,
      },
    };
    await mkdir(OPS, { recursive: true });
    await writeFile(join(OPS, "phase64d2a-capacity-evidence.json"), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify({
      ok: capacityOk,
      footballDiffs,
      byteDrift,
      knownSqlBytes: knownSql,
      stressedReserveDecimalGb: DECIMAL_GB - stress,
      unstressedReserveBinaryGib: BINARY_GIB - planning,
    }, null, 2));
    if (!capacityOk) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
    await restore.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
