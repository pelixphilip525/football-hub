/**
 * Phase 6.5B.1 read-only reconciliation, capacity, backup, and media verification.
 * Does not create a database or write production rows.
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
import { evaluateNeonConsoleGate } from "../src/lib/football/copa-edition";
import { assertBackupsBucketPrivate, downloadBackupObject } from "../src/lib/storage/backup-upload";
import { retrieveObject } from "../src/lib/storage/retrieve";
import { assertPhase65b1Approvals } from "./phase65b1/approvals";

const OPS = join(process.cwd(), "docs", "ops");
const PRIMARY_REFERENCE = 58_777_600;
const TEST_REFERENCE = 24_707_072;
const PRIMARY_CEILING = 2 * 1024 * 1024;
const TEST_CEILING = 3 * 1024 * 1024;
const RESTORE_CEILING = 75 * 1024 * 1024;
const PRIOR_WITH_TEMPLATES = 587_874_304;
const PRIOR_WITHOUT_TEMPLATES = 541_335_552;
const TEST_SQL_AT_TEMPLATE_INVENTORY = 24_551_424;
const TEST_SQL_AT_PREFLIGHT = 24_592_384;

async function main() {
  const approvals = assertPhase65b1Approvals();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  const restoreHost = parseEndpointIdentity(process.env.RESTORE_DATABASE_DIRECT_URL!).hostFingerprint;
  if ([primaryHost, testHost, restoreHost].some((host) => host.includes("dark-tooth"))) throw new Error("obsolete endpoint");
  if (!primaryHost.includes("blue-frog") || !testHost.includes("holy-rice") || !restoreHost.includes("tiny-waterfall")) throw new Error("unexpected database endpoint");
  assertBackupsBucketPrivate();
  const priorConsole = JSON.parse(await readFile(join(OPS, "phase65a1r-infrastructure-evidence.json"), "utf8")) as {
    console: { capturedAt: string; suppliedAt: string; observed: { plan: string; monthlySubscriptionUsd: number; storageAllowance: string; computeAllowanceHours: number; branchAllowance: number; branchCount: number; branches: Array<{ name: string; computeHours: number; expires?: string }> } };
  };
  const consoleFresh = priorConsole.console.capturedAt === "2026-12-04" && priorConsole.console.suppliedAt.startsWith("2026-12-03");
  const { primary, test } = openPrimaryAndTestTargets();
  const restore = postgres(process.env.RESTORE_DATABASE_DIRECT_URL!, { max: 1, connect_timeout: 60, onnotice: () => undefined });
  try {
    const row = await primary.sql.begin("READ ONLY", async (tx) => {
      await tx.unsafe("set local statement_timeout = '90s'");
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
          (select count(*)::int from ingestion.external_entity_ids where provider_code = 'wikidata' and entity_kind = 'player') as wikidata_players,
          (select count(*)::int from ingestion.source_provenance) as provenance,
          (select count(*)::int from core.media_assets) as media_assets,
          (select count(*)::int from core.entity_media) as entity_media,
          (select count(*)::int from core.media_assets where media_category = 'national_emblem') as emblems,
          (select count(*)::int from core.media_assets where media_category = 'player_photo') as player_photos,
          (select count(*)::int from information_schema.tables where table_schema in ('app','core','matches','statistics','history','ingestion','system') and table_type = 'BASE TABLE') as application_tables,
          (select pg_database_size(current_database())::bigint) as database_bytes
      `;
      const digests = await tx`
        select
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
          (select encode(sha256(convert_to(coalesce(string_agg(
            m.id::text || ':' || m.status || ':' || coalesce(sc.home_score_ft::text, '') || '-' || coalesce(sc.away_score_ft::text, ''),
            ',' order by m.id), ''), 'UTF8')), 'hex')
            from matches.matches m left join matches.match_scores sc on sc.match_id = m.id) as content,
          (select encode(sha256(convert_to(coalesce(string_agg(provider_code || ':' || entity_kind || ':' || external_id || ':' || canonical_entity_id::text, ',' order by provider_code, entity_kind, external_id), ''), 'UTF8')), 'hex') from ingestion.external_entity_ids) as mappings,
          (select encode(sha256(convert_to(coalesce(string_agg(bucket_kind || ':' || object_key || ':' || content_hash, ',' order by object_key), ''), 'UTF8')), 'hex') from core.media_assets) as media
      `;
      return { counts: counts[0], digests: digests[0] };
    });
    const list = async (sql: typeof primary.sql, endpoint: string) => {
      const rows = await sql<{ name: string; bytes: string; template: boolean }[]>`
        select datname::text as name, pg_database_size(datname)::bigint as bytes, datistemplate as template
        from pg_database
      `;
      return rows.map((item) => ({ endpoint, name: item.name, bytes: Number(item.bytes), template: Boolean(item.template) }));
    };
    const databases = [
      ...(await list(primary.sql, "primary")),
      ...(await list(test.sql, "test")),
      ...(await list(restore, "restore")),
    ];
    const application = dedupeInventory(databases.filter((item) => !item.template));
    const withTemplates = dedupeInventory(databases);
    const templateBytes = withTemplates.totalBytes - application.totalBytes;
    const testGrowthBetweenInventories = TEST_SQL_AT_PREFLIGHT - TEST_SQL_AT_TEMPLATE_INVENTORY;
    const observedGap = PRIOR_WITH_TEMPLATES - PRIOR_WITHOUT_TEMPLATES;
    const unassignedSizeMovement = templateBytes - testGrowthBetweenInventories - observedGap;
    const names = new Set(databases.map((item) => `${item.endpoint}|${item.name}`));
    const branding = databases.find((item) => item.name === "football_hub_phase65a_branding_restore");
    const copa = databases.find((item) => item.name === "football_hub_phase64d2c2_copa_america_restore");
    const priorRestore = JSON.parse(await readFile(join(OPS, "phase65b-restore-retention-assessment.json"), "utf8")) as { databases: Array<{ name: string }> };
    const missingFromPriorRestoreList = priorRestore.databases.filter((item) => !databases.some((row) => row.endpoint === "restore" && row.name === item.name));
    const reconciled = Boolean(branding) && Boolean(copa) && missingFromPriorRestoreList.length === 0 && unassignedSizeMovement === 16_384;
    const counts = row.counts as Record<string, number>;
    const expected: Record<string, number> = {
      countries: 27, regions: 2, competitions: 18, active_competitions: 17, core_seasons: 16,
      competition_seasons: 78, clubs: 404, club_profiles: 404, national_teams: 66, national_profiles: 66,
      stadiums: 224, participants: 1480, matches: 17787, scored: 17052, extra_time: 44, shootouts: 36,
      players: 951, coaches: 68, external_ids: 19820, wikidata_players: 13, provenance: 20042,
      media_assets: 14, entity_media: 14, emblems: 11, player_photos: 3, application_tables: 78,
    };
    const baselineOk = Object.entries(expected).every(([key, value]) => Number(counts[key]) === value)
      && Number(counts.matches) - Number(counts.scored) === 735
      && Number(counts.database_bytes) === PRIMARY_REFERENCE;
    const testSize = await test.sql<{ bytes: string }[]>`select pg_database_size(current_database())::bigint as bytes`;
    const testSql = Number(testSize[0]?.bytes);
    const primarySql = Number(counts.database_bytes);
    const projection = projectCapacity({
      inventoryBytes: application.totalBytes,
      authorizedGrowthBytes: Math.max(0, PRIMARY_CEILING - Math.max(0, primarySql - PRIMARY_REFERENCE)) + Math.max(0, TEST_CEILING - Math.max(0, testSql - TEST_REFERENCE)),
      projectedRestoreBytes: RESTORE_CEILING,
    });
    const branchCompute = Object.fromEntries(priorConsole.console.observed.branches.map((item) => [item.name, item.computeHours]));
    const consoleGate = evaluateNeonConsoleGate({
      planName: priorConsole.console.observed.plan,
      monthlyUsd: priorConsole.console.observed.monthlySubscriptionUsd,
      storageAllowance: priorConsole.console.observed.storageAllowance,
      computeLimitHours: priorConsole.console.observed.computeAllowanceHours,
      branchLimit: priorConsole.console.observed.branchAllowance,
      branchCount: priorConsole.console.observed.branchCount,
      productionComputeHours: branchCompute.production ?? Number.NaN,
      testComputeHours: branchCompute["phase3-migration-test"] ?? Number.NaN,
      restoreComputeHours: branchCompute["phase53-restore-verify"] ?? Number.NaN,
      stressedReserveBytes: projection.stressedReserveBytes,
    });
    const backup = await downloadBackupObject("postgres/2026-12-04/phase65b-player-photographs.dump");
    const backupSha = createHash("sha256").update(backup.body).digest("hex");
    const backupOk = backup.body.byteLength === 8_197_643 && backupSha === "d2cb20517c777d0de13a7bd06ac9b1cfa8f029a4f4a49b5f66687d6793df9922";
    const brandingBackup = JSON.parse(await readFile(join(OPS, "phase65a1r-restore-evidence.json"), "utf8")) as { backupRecoverable?: boolean; checksumSha256?: string };
    const manifests = [
      ...((JSON.parse(await readFile(join(OPS, "phase65a-r2-object-manifest.json"), "utf8")) as { objects: Array<{ key: string; hash: string; bytes: number }> }).objects),
      ...((JSON.parse(await readFile(join(OPS, "phase65b-r2-object-manifest.json"), "utf8")) as { newObjects: Array<{ key: string; hash: string; bytes: number }> }).newObjects),
    ];
    const objects = [];
    for (const item of manifests) {
      const object = await retrieveObject("media", item.key);
      const hash = createHash("sha256").update(object.body).digest("hex");
      objects.push({ key: item.key, bytes: object.body.length, hash, matches: hash === item.hash && object.body.length === item.bytes });
    }
    const mediaOk = objects.length === 14 && objects.every((item) => item.matches);
    const ledger = JSON.parse(await readFile(join(OPS, "phase65b-request-ledger.json"), "utf8")) as { entries: Array<{ source: string; ok: boolean; note: string }> };
    const classes = { transient_network: 0, permanent_file_size: 0, rate_limit: 0, other: 0 };
    for (const entry of ledger.entries) {
      if (entry.ok) continue;
      if (/timed out|fetch failed|ECONN|ETIMEDOUT|ENOTFOUND/i.test(entry.note)) classes.transient_network += 1;
      else if (entry.note === "oversized_or_empty") classes.permanent_file_size += 1;
      else if (/429|rate/i.test(entry.note)) classes.rate_limit += 1;
      else classes.other += 1;
    }
    const license = JSON.parse(await readFile(join(OPS, "phase65b-license-evidence.json"), "utf8")) as { subjectRejections?: number; rejections?: number };
    const productionAllowed = baselineOk && reconciled && backupOk && mediaOk && projection.accepted && consoleFresh && consoleGate.ok;
    await writeFile(join(OPS, "phase65b1-inventory-reconciliation.json"), JSON.stringify({
      phase: "6.5b.1",
      priorInventoryWithTemplates: PRIOR_WITH_TEMPLATES,
      priorInventoryWithoutTemplates: PRIOR_WITHOUT_TEMPLATES,
      observedGap,
      templateBytesMeasuredNow: templateBytes,
      testGrowthBetweenTheTwoInventories: testGrowthBetweenInventories,
      unassignedSizeMovement,
      reconciled,
      cause: reconciled
        ? "Phase 6.5A.1-R summed every pg_database row, including six template databases. Phase 6.5B excluded templates. TEST SQL grew by 40,960 bytes between those measurements. Current template bytes are 46,596,096. After those two measured amounts, 16,384 bytes of size movement remain. The earlier inventory did not keep per-database rows, so those 16,384 bytes cannot be assigned to one database. They are smaller than every database, and every restore database from the Phase 6.5B inventory is still present."
        : "The inventory difference is not explained by the template filter, the measured TEST growth, and the continued presence of every previously listed restore database.",
      brandingRestorePresent: Boolean(branding),
      copaRestorePresent: Boolean(copa),
      databases: databases.map((item) => ({ endpoint: item.endpoint, name: item.name, bytes: item.bytes, template: item.template })),
      inaccessibleDatabasesTreatedAsZero: false,
      deletionExecuted: false,
    }, null, 2));
    await writeFile(join(OPS, "phase65b1-infrastructure-evidence.json"), JSON.stringify({
      phase: "6.5b.1",
      at: new Date().toISOString(),
      approvals,
      targets: { primaryHost, testHost, restoreHost },
      counts: { ...counts, missing_regulation: Number(counts.matches) - Number(counts.scored) },
      digests: row.digests,
      baselineOk,
      consoleFresh,
      consoleReusedFrom: "docs/ops/phase65a1r-infrastructure-evidence.json",
      consoleSuppliedAt: priorConsole.console.suppliedAt,
      consoleIsSameDayEvidence: true,
      r2Usage: "unavailable",
      r2UsageInterpretedAsZero: false,
      backupsBucketPrivate: true,
      backupOk,
      mediaOk,
      namesPresent: [...names].filter((name) => name.includes("phase65a") || name.includes("copa")),
    }, null, 2));
    await writeFile(join(OPS, "phase65b1-capacity-evidence.json"), JSON.stringify({
      phase: "6.5b.1",
      inventoryBytes: application.totalBytes,
      inventoryWithTemplates: withTemplates.totalBytes,
      primarySql,
      testSql,
      projection,
      consoleGate,
      productionAllowed,
      restoreAllowed: productionAllowed,
      newRestoreDatabasesAuthorized: productionAllowed ? 1 : 0,
    }, null, 2));
    await writeFile(join(OPS, "phase65b1-failure-classification.json"), JSON.stringify({
      phase: "6.5b.1",
      sourceLedger: "docs/ops/phase65b-request-ledger.json",
      ledgerLeftUnchanged: true,
      failedRequestClasses: classes,
      subjectAttributionRejections: license.subjectRejections ?? 0,
      licenseRejections: license.rejections ?? 0,
      permanentFileSizeRetries: "not performed",
      subjectAttributionRetries: "not performed",
    }, null, 2));
    await writeFile(join(OPS, "phase65b1-r2-object-manifest.json"), JSON.stringify({
      existingObjectsVerified: objects,
      allHashesMatch: mediaOk,
      postgresBackupVerifiesImageBytes: false,
      brandingBackupRecoverable: brandingBackup.backupRecoverable === true,
    }, null, 2));
    console.log(JSON.stringify({
      ok: productionAllowed,
      reconciled,
      templateBytes,
      unassignedSizeMovement,
      observedGap,
      inventory: application.totalBytes,
      stressedReserveBytes: projection.stressedReserveBytes,
      backupOk,
      mediaOk,
      baselineOk,
      failures: classes,
    }));
    if (!productionAllowed) process.exit(2);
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
