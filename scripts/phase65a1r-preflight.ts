/**
 * Read-only capacity gate for the Phase 6.5A branding restore.
 * Does not create a database and does not write production rows.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { dedupeInventory, projectCapacity } from "../src/lib/infrastructure/capacity";
import { evaluateNeonConsoleGate } from "../src/lib/football/copa-edition";
import { assertPhase65a1Approvals } from "./phase65a1/approvals";
import { RESTORE_DATABASE } from "./phase65a1/scope";

const OPS = join(process.cwd(), "docs", "ops");
const PRIMARY_SQL_ORIGINAL = 58_662_912;
const TEST_SQL_ORIGINAL = 24_166_400;
const PRIMARY_CEILING = 2 * 1024 * 1024;
const TEST_CEILING = 3 * 1024 * 1024;
const RESTORE_CEILING = 75 * 1024 * 1024;

const consoleEvidence = {
  capturedAt: "2026-12-04",
  suppliedAt: "2026-12-03T16:32:00-08:00",
  source: "Owner Neon Branches, Billing, and production overview screenshots supplied for Phase 6.5A.1-R.",
  project: "football-hub",
  observed: {
    plan: "Free Plan",
    monthlySubscriptionUsd: 0,
    storageAllowanceVisible: "1 GB storage",
    storageAllowanceScope: "What's included per project",
    storageAllowance: "1 GB per project",
    computeAllowanceHours: 100,
    computeAllowanceVisible: "100 compute hours",
    branchAllowance: 10,
    branchAllowanceVisible: "10 branches",
    branchCount: 3,
    autoscaling: "Autoscaling to 2 CU",
    usagePeriodOnProductionOverview: "Since Nov 30, 2026",
    branches: [
      {
        name: "production",
        default: true,
        displayedStorage: "82.86 MB",
        storageScope: "production branch column and production overview storage figure",
        computeHours: 4.13,
        status: "Active",
        primaryCompute: "0.25-2 CU",
        expiration: "Never",
        history: "1.85 MB",
        networkTransfer: "289.24 MB",
        neonObjectStorage: "0 kB",
      },
      {
        name: "phase3-migration-test",
        displayedStorage: null,
        computeHours: 1.26,
        status: "Active",
        primaryCompute: "0.25-2 CU",
        expiration: "12 days",
      },
      {
        name: "phase53-restore-verify",
        displayedStorage: null,
        computeHours: 1.42,
        status: "Idle",
        computeLastActive: "13 minutes ago",
        primaryCompute: "0.25-2 CU",
        expiration: "12 days",
      },
    ],
  },
  calculated: {
    displayedBranchComputeHours: 6.81,
    calculation: "4.13 + 1.26 + 1.42",
    estimatedRemainingComputeHours: 93.19,
    assumption: "Remaining compute assumes the three displayed branch readings belong to the production overview usage period and cover every branch.",
  },
  unavailable: [
    "billing-page invoice period",
    "project-wide billable storage",
    "TEST branch displayed storage",
    "restore branch displayed storage",
  ],
  notInterpreted: [
    "A storage dash on a child branch is unavailable, not zero.",
    "82.86 MB is the production branch storage figure, not project-wide billable storage.",
    "The displayed 0 kB is Neon object storage on the production overview, not SQL inventory and not Cloudflare R2.",
    "1.85 MB history and 289.24 MB network transfer are production-overview figures, not database sizes.",
  ],
};

async function main() {
  assertPhase65a1Approvals();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  const restoreHost = parseEndpointIdentity(process.env.RESTORE_DATABASE_DIRECT_URL!).hostFingerprint;
  if ([primaryHost, testHost, restoreHost].some((host) => host.includes("dark-tooth"))) throw new Error("obsolete endpoint");
  if (!primaryHost.includes("blue-frog") || !testHost.includes("holy-rice") || !restoreHost.includes("tiny-waterfall")) {
    throw new Error("unexpected database endpoint");
  }
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const row = await primary.sql.begin("READ ONLY", async (tx) => {
      await tx.unsafe("set local statement_timeout = '60s'");
      const counts = await tx`
        select
          (select count(*)::int from matches.matches) as matches,
          (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
          (select count(*)::int from core.teams where team_kind = 'club') as clubs,
          (select count(*)::int from core.teams where team_kind = 'national') as national_teams,
          (select count(*)::int from core.players) as players,
          (select count(*)::int from core.coaches) as coaches,
          (select count(*)::int from core.stadiums) as stadiums,
          (select count(*)::int from core.competitions) as competitions,
          (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
          (select count(*)::int from core.competition_seasons) as competition_seasons,
          (select count(*)::int from core.competition_participants) as participants,
          (select count(*)::int from ingestion.external_entity_ids) as external_ids,
          (select count(*)::int from ingestion.source_provenance) as provenance,
          (select count(*)::int from core.media_assets) as media_assets,
          (select count(*)::int from core.entity_media) as entity_media,
          (select count(*)::int from information_schema.tables
            where table_schema in ('app','core','matches','statistics','history','ingestion','system')
              and table_type = 'BASE TABLE') as application_tables,
          (select pg_database_size(current_database())::bigint) as database_bytes
      `;
      const digests = await tx`
        select
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as clubs,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
          (select encode(sha256(convert_to(coalesce(string_agg(
            m.id::text || ':' || m.status || ':' || coalesce(sc.home_score_ft::text, '') || '-' || coalesce(sc.away_score_ft::text, ''),
            ',' order by m.id), ''), 'UTF8')), 'hex')
            from matches.matches m left join matches.match_scores sc on sc.match_id = m.id) as content,
          (select encode(sha256(convert_to(coalesce(string_agg(entity_id::text || ':' || media_asset_id::text || ':' || role, ',' order by entity_id, media_asset_id, role), ''), 'UTF8')), 'hex') from core.entity_media) as media_links
      `;
      return { counts: counts[0], digests: digests[0] };
    });
    const testSize = await test.sql`select pg_database_size(current_database())::bigint as bytes`;
    const restore = (await import("postgres")).default(process.env.RESTORE_DATABASE_DIRECT_URL!, { max: 1, connect_timeout: 60, onnotice: () => undefined });
    const restoreDbs = await restore`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`;
    await restore.end({ timeout: 5 });
    const primaryDbs = await primary.sql`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`;
    const testDbs = await test.sql`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`;
    const inventory = dedupeInventory([
      ...primaryDbs.map((item) => ({ endpoint: "primary", name: item.name, bytes: Number(item.bytes) })),
      ...testDbs.map((item) => ({ endpoint: "test", name: item.name, bytes: Number(item.bytes) })),
      ...restoreDbs.map((item) => ({ endpoint: "restore", name: item.name, bytes: Number(item.bytes) })),
    ]);
    const counts = row.counts as Record<string, number | string>;
    const primarySql = Number(counts.database_bytes);
    const testSql = Number(testSize[0]?.bytes);
    const primaryConsumed = primarySql - PRIMARY_SQL_ORIGINAL;
    const testConsumed = testSql - TEST_SQL_ORIGINAL;
    const remainingPrimary = PRIMARY_CEILING - primaryConsumed;
    const remainingTest = TEST_CEILING - testConsumed;
    const projection = projectCapacity({
      inventoryBytes: inventory.totalBytes,
      authorizedGrowthBytes: Math.max(0, remainingPrimary) + Math.max(0, remainingTest),
      projectedRestoreBytes: RESTORE_CEILING,
    });
    const branchCompute = Object.fromEntries(consoleEvidence.observed.branches.map((item) => [item.name, item.computeHours]));
    const consoleGate = evaluateNeonConsoleGate({
      planName: consoleEvidence.observed.plan,
      monthlyUsd: consoleEvidence.observed.monthlySubscriptionUsd,
      storageAllowance: consoleEvidence.observed.storageAllowance,
      computeLimitHours: consoleEvidence.observed.computeAllowanceHours,
      branchLimit: consoleEvidence.observed.branchAllowance,
      branchCount: consoleEvidence.observed.branchCount,
      productionComputeHours: branchCompute.production ?? Number.NaN,
      testComputeHours: branchCompute["phase3-migration-test"] ?? Number.NaN,
      restoreComputeHours: branchCompute["phase53-restore-verify"] ?? Number.NaN,
      stressedReserveBytes: projection.stressedReserveBytes,
    });
    const expected: Record<string, number> = {
      matches: 17787,
      scored: 17052,
      clubs: 404,
      national_teams: 66,
      players: 951,
      coaches: 68,
      stadiums: 224,
      competitions: 18,
      active_competitions: 17,
      competition_seasons: 78,
      participants: 1480,
      external_ids: 19807,
      provenance: 20026,
      media_assets: 11,
      entity_media: 11,
      application_tables: 78,
    };
    const baselineOk = Object.entries(expected).every(([key, value]) => Number(counts[key]) === value)
      && Number(counts.matches) - Number(counts.scored) === 735
      && primarySql === 58_769_408
      && remainingPrimary === 1_990_656
      && remainingTest > 0
      && testConsumed >= 385_024;
    const alreadyExists = restoreDbs.some((item) => item.name === RESTORE_DATABASE);
    const createRestoreDatabase = baselineOk && projection.accepted && consoleGate.ok && !alreadyExists && remainingPrimary >= 0;
    const infrastructure = {
      phase: "6.5a.1-r",
      at: new Date().toISOString(),
      targets: { primaryHost, testHost, restoreHost, restoreBranch: "phase53-restore-verify" },
      counts: { ...counts, missing_regulation: Number(counts.matches) - Number(counts.scored), database_bytes: primarySql },
      digests: row.digests,
      testSqlBytes: testSql,
      baselineOk,
      console: consoleEvidence,
      consoleFresh: true,
      consoleGate,
    };
    const capacity = {
      phase: "6.5a.1-r",
      at: new Date().toISOString(),
      inventoryBytes: inventory.totalBytes,
      previousMeasurementNotReused: 536_412_160,
      primarySql,
      testSql,
      primaryConsumed,
      testConsumed,
      remainingPrimary,
      remainingTest,
      restoreCeiling: RESTORE_CEILING,
      projection,
      consoleGate,
      createRestoreDatabase,
      restoreAlreadyExists: alreadyExists,
      databasesDeleted: 0,
    };
    await writeFile(join(OPS, "phase65a1r-infrastructure-evidence.json"), JSON.stringify(infrastructure, null, 2));
    await writeFile(join(OPS, "phase65a1r-capacity-evidence.json"), JSON.stringify(capacity, null, 2));
    console.log(JSON.stringify({
      ok: baselineOk,
      createRestoreDatabase,
      inventoryBytes: inventory.totalBytes,
      primarySql,
      testSql,
      remainingPrimary,
      remainingTest,
      stressedReserveBytes: projection.stressedReserveBytes,
      consoleOk: consoleGate.ok,
    }));
    if (!createRestoreDatabase) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "preflight_failed";
  console.log(JSON.stringify({ ok: false, message: message.slice(0, 300) }));
  process.exit(1);
});
