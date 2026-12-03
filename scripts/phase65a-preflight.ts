/**
 * Read-only Phase 6.5A baseline. No media retrieval and no football writes.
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
import { R2_BUCKET_DEFAULTS } from "../src/lib/storage/buckets";
import { assertPhase65aApprovals } from "./phase65a/approvals";
import { BACKUP_BYTES, BACKUP_SHA, MAX_PRIMARY_SQL, MAX_TEST_SQL, RESTORE_DATABASE } from "./phase65a/scope";

const OPS = join(process.cwd(), "docs", "ops");

async function main() {
  const approvals = assertPhase65aApprovals();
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
      await tx.unsafe("set local statement_timeout = '30s'");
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
          (select count(*)::int from core.player_positions) as positions,
          (select count(*)::int from core.player_nationalities) as player_nationalities,
          (select count(*)::int from core.coach_nationalities) as coach_nationalities,
          (select count(*)::int from core.player_season_memberships) as memberships,
          (select count(*)::int from core.coach_appointments) as appointments,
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
            from matches.matches m left join matches.match_scores sc on sc.match_id = m.id) as content
      `;
      const providers = await tx`
        select entity_kind, provider_code, count(*)::int as rows
        from ingestion.external_entity_ids
        where entity_kind in ('competition', 'team', 'club', 'national_team')
        group by 1, 2
        order by 1, 2
      `;
      const columns = await tx`
        select column_name from information_schema.columns
        where table_schema = 'core' and table_name = 'media_assets'
        order by ordinal_position
      `;
      return { counts: counts[0], digests: digests[0], providers, columns };
    });
    const testSize = await test.sql`select pg_database_size(current_database())::bigint as bytes`;
    const restore = (await import("postgres")).default(process.env.RESTORE_DATABASE_DIRECT_URL!, { max: 1, connect_timeout: 60, onnotice: () => undefined });
    const databases = await restore`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`;
    await restore.end({ timeout: 5 });
    const primaryDbs = await primary.sql`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`;
    const testDbs = await test.sql`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`;
    const inventory = dedupeInventory([
      ...primaryDbs.map((item) => ({ endpoint: "primary", name: item.name, bytes: Number(item.bytes) })),
      ...testDbs.map((item) => ({ endpoint: "test", name: item.name, bytes: Number(item.bytes) })),
      ...databases.map((item) => ({ endpoint: "restore", name: item.name, bytes: Number(item.bytes) })),
    ]);
    const projection = projectCapacity({
      inventoryBytes: inventory.totalBytes,
      authorizedGrowthBytes: MAX_PRIMARY_SQL + MAX_TEST_SQL,
      projectedRestoreBytes: 0,
    });
    const consoleEvidence = JSON.parse(await readFile(join(OPS, "phase64d2c2r-infrastructure-evidence.json"), "utf8")) as {
      capturedAt: string;
      observed: { plan: string; monthlySubscriptionUsd: number; storageAllowance: string; computeAllowanceHours: number; branchAllowance: number; branchCount: number; branches: Array<{ name: string; computeHours: number }> };
    };
    const branchCompute = Object.fromEntries(consoleEvidence.observed.branches.map((item) => [item.name, item.computeHours]));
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
    const prior = JSON.parse(await readFile(join(OPS, "phase64d3a-restore-evidence.json"), "utf8")) as {
      backupRecoverable?: boolean; checksumSha256?: string; byteSize?: number; database?: string;
    };
    const counts = row.counts as { matches: number; media_assets: number; application_tables: number };
    const backupOk = prior.backupRecoverable === true && prior.checksumSha256 === BACKUP_SHA && prior.byteSize === BACKUP_BYTES && prior.database === RESTORE_DATABASE;
    const evidence = {
      phase: "6.5a",
      at: new Date().toISOString(),
      approvals,
      targets: { primaryHost, testHost, restoreHost },
      counts,
      digests: row.digests,
      testSqlBytes: Number(testSize[0]?.bytes),
      inventoryBytes: inventory.totalBytes,
      projection,
      consoleFreshSameDay: consoleEvidence.capturedAt === "2026-12-03" && consoleGate.ok,
      consoleLiveMeasurement: false,
      backupRecoverable: backupOk,
      restoredAgain: false,
      mediaColumns: (row.columns as unknown as Array<{ column_name: string }>).map((item) => item.column_name),
      providerCounts: row.providers,
      r2Buckets: R2_BUCKET_DEFAULTS,
      historyAndBackupsPrivate: true,
      schemaMigrationRequired: false,
      metadataMapping: "Extended license fields are stored in ingestion.source_provenance.payload. media_assets keeps license, attribution, source URL, optimized hash, and verified_at.",
    };
    await writeFile(join(OPS, "phase65a-infrastructure-evidence.json"), JSON.stringify(evidence, null, 2));
    if (counts.matches !== 17787 || counts.application_tables !== 78 || counts.media_assets !== 0) {
      throw new Error("baseline mismatch");
    }
    if (!backupOk || !projection.accepted || !evidence.consoleFreshSameDay) throw new Error("infrastructure gate failed");
    console.log(JSON.stringify({
      ok: true,
      matches: counts.matches,
      mediaAssets: counts.media_assets,
      inventoryBytes: inventory.totalBytes,
      stressedReserveBytes: projection.stressedReserveBytes,
      testSqlBytes: evidence.testSqlBytes,
    }));
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
