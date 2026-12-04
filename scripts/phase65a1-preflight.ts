/**
 * Read-only Phase 6.5A.1 baseline and capacity gate.
 * Does not restore a database and does not write football or media rows.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { dedupeInventory, projectCapacity } from "../src/lib/infrastructure/capacity";
import { evaluateNeonConsoleGate } from "../src/lib/football/copa-edition";
import { assertBackupsBucketPrivate } from "../src/lib/storage/backup-upload";
import { assertPhase65a1Approvals } from "./phase65a1/approvals";
import { BRANDING_BACKUP, EXPECTED, PHASE65A1_LIMITS, PRIMARY_SQL_REFERENCE, RESTORE_DATABASE, TEST_SQL_REFERENCE } from "./phase65a1/scope";

const OPS = join(process.cwd(), "docs", "ops");

async function main() {
  const approvals = assertPhase65a1Approvals();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  const restoreHost = parseEndpointIdentity(process.env.RESTORE_DATABASE_DIRECT_URL!).hostFingerprint;
  if ([primaryHost, testHost, restoreHost].some((host) => host.includes("dark-tooth"))) throw new Error("obsolete endpoint");
  if (!primaryHost.includes("blue-frog") || !testHost.includes("holy-rice") || !restoreHost.includes("tiny-waterfall")) {
    throw new Error("unexpected database endpoint");
  }
  assertBackupsBucketPrivate();
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const row = await primary.sql.begin("READ ONLY", async (tx) => {
      await tx.unsafe("set local statement_timeout = '60s'");
      const counts = await tx`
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
          (select count(*)::int from matches.match_scores where home_score_et is not null) as extra_time,
          (select count(*)::int from matches.match_scores where home_score_pen is not null) as shootouts,
          (select count(*)::int from core.players) as players,
          (select count(*)::int from core.coaches) as coaches,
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
          (select encode(sha256(convert_to(coalesce(string_agg(provider_code || ':' || entity_kind || ':' || external_id || ':' || canonical_entity_id::text, ',' order by provider_code, entity_kind, external_id), ''), 'UTF8')), 'hex') from ingestion.external_entity_ids) as mappings,
          (select encode(sha256(convert_to(coalesce(string_agg(entity_id::text || ':' || media_asset_id::text || ':' || role, ',' order by entity_id, media_asset_id, role), ''), 'UTF8')), 'hex') from core.entity_media) as media_links,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text || ':' || content_hash, ',' order by id), ''), 'UTF8')), 'hex') from core.media_assets) as media_content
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
    const projection = projectCapacity({
      inventoryBytes: inventory.totalBytes,
      authorizedGrowthBytes: PHASE65A1_LIMITS.remainingPrimarySql + PHASE65A1_LIMITS.remainingTestSql,
      projectedRestoreBytes: PHASE65A1_LIMITS.restoreSqlCeiling,
    });
    let consoleEvidence: {
      capturedAt?: string;
      source?: string;
      observed?: {
        plan: string;
        monthlySubscriptionUsd: number;
        storageAllowance: string;
        computeAllowanceHours: number;
        branchAllowance: number;
        branchCount: number;
        branches: Array<{ name: string; computeHours: number; displayedStorage?: string | null; expiration?: string | null }>;
      };
      unavailable?: string[];
    } | null = null;
    try {
      consoleEvidence = JSON.parse(await readFile(join(OPS, "phase65a1-console-evidence.json"), "utf8"));
    } catch {
      consoleEvidence = null;
    }
    const capturedAt = consoleEvidence?.capturedAt ?? null;
    const consoleFresh = capturedAt === new Date().toISOString().slice(0, 10) && consoleEvidence?.source !== "reused-december-3";
    const branches = consoleEvidence?.observed?.branches ?? [];
    const branchCompute = Object.fromEntries(branches.map((item) => [item.name, item.computeHours]));
    const consoleGate = consoleEvidence?.observed ? evaluateNeonConsoleGate({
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
    }) : { ok: false, unavailable: ["fresh console reading"] };
    const counts = row.counts as Record<string, number | string>;
    const missingRegulation = Number(counts.matches) - Number(counts.scored);
    const baseline = {
      countries: Number(counts.countries) === EXPECTED.countries,
      regions: Number(counts.regions) === EXPECTED.regions,
      competitions: Number(counts.competitions) === EXPECTED.competitions,
      activeCompetitions: Number(counts.active_competitions) === EXPECTED.activeCompetitions,
      coreSeasons: Number(counts.core_seasons) === EXPECTED.coreSeasons,
      competitionSeasons: Number(counts.competition_seasons) === EXPECTED.competitionSeasons,
      clubs: Number(counts.clubs) === EXPECTED.clubs,
      clubProfiles: Number(counts.club_profiles) === EXPECTED.clubProfiles,
      nationalTeams: Number(counts.national_teams) === EXPECTED.nationalTeams,
      nationalProfiles: Number(counts.national_profiles) === EXPECTED.nationalProfiles,
      stadiums: Number(counts.stadiums) === EXPECTED.stadiums,
      participants: Number(counts.participants) === EXPECTED.participants,
      matches: Number(counts.matches) === EXPECTED.matches,
      scored: Number(counts.scored) === EXPECTED.scored,
      missingRegulation: missingRegulation === EXPECTED.missingRegulation,
      extraTime: Number(counts.extra_time) === EXPECTED.extraTime,
      shootouts: Number(counts.shootouts) === EXPECTED.shootouts,
      players: Number(counts.players) === EXPECTED.players,
      coaches: Number(counts.coaches) === EXPECTED.coaches,
      externalIds: Number(counts.external_ids) === EXPECTED.externalIds,
      provenance: Number(counts.provenance) === EXPECTED.provenance,
      mediaAssets: Number(counts.media_assets) === EXPECTED.mediaAssets,
      entityMedia: Number(counts.entity_media) === EXPECTED.entityMedia,
      applicationTables: Number(counts.application_tables) === EXPECTED.applicationTables,
      primarySql: Number(counts.database_bytes) === PRIMARY_SQL_REFERENCE,
      testSql: Number(testSize[0]?.bytes) >= TEST_SQL_REFERENCE
        && Number(testSize[0]?.bytes) - TEST_SQL_REFERENCE <= PHASE65A1_LIMITS.remainingTestSql,
    };
    const baselineOk = Object.values(baseline).every(Boolean);
    const restoreAlreadyExists = restoreDbs.some((item) => item.name === RESTORE_DATABASE);
    const createRestoreDatabase = baselineOk && projection.accepted && consoleFresh && consoleGate.ok && !restoreAlreadyExists;
    const evidence = {
      phase: "6.5a.1",
      at: new Date().toISOString(),
      approvals,
      targets: { primaryHost, testHost, restoreHost, restoreBranch: "phase53-restore-verify" },
      counts: { ...counts, missing_regulation: missingRegulation, database_bytes: Number(counts.database_bytes) },
      digests: row.digests,
      testSqlBytes: Number(testSize[0]?.bytes),
      baseline,
      baselineOk,
      inventoryBytes: inventory.totalBytes,
      inventoryEstimateBeforeMeasurement: 536_322_048,
      projection,
      console: consoleEvidence,
      consoleFresh,
      consoleLiveMeasurement: false,
      consoleGate,
      r2Usage: "unavailable",
      r2UsageInterpretedAsZero: false,
      backupsBucketPrivate: true,
      brandingBackup: BRANDING_BACKUP,
      createRestoreDatabase,
      restoreAlreadyExists,
      restoredDatabase: null,
    };
    await writeFile(join(OPS, "phase65a1-infrastructure-evidence.json"), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify({
      ok: baselineOk,
      createRestoreDatabase,
      inventoryBytes: inventory.totalBytes,
      stressedReserveBytes: projection.stressedReserveBytes,
      consoleFresh,
      externalIds: Number(counts.external_ids),
      primarySql: Number(counts.database_bytes),
      testSql: Number(testSize[0]?.bytes),
    }));
    if (!baselineOk || !createRestoreDatabase) process.exit(2);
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
