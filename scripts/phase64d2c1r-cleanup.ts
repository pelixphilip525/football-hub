/**
 * Dry-run by default. --execute drops only the four allowlisted restore databases
 * after every backup has been downloaded and hashed.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { dedupeInventory, minimumReclamationBytes, projectCapacity } from "../src/lib/infrastructure/capacity";
import { assertBackupsBucketPrivate, downloadBackupObject } from "../src/lib/storage/backup-upload";
import { assertCleanupAndRestoreApprovals, assertPhase64d2c1rApproval } from "./phase64d2c1r/approvals";
import { CLEANUP_ALLOWLIST, cleanupTargetDecision, PROTECTED_DATABASES } from "./phase64d2c1r/allowlist";
import { EXPECTED, MAX_PROJECTED_RESTORE_BYTES, MAX_TEST_SQL_BYTES, PAGE_DRIFT_BYTES } from "./phase64d2c1/scope";

const OPS = join(process.cwd(), "docs", "ops");
const execute = process.argv.includes("--execute");

type Verification = {
  name: string;
  objectKey: string;
  evidenceFile: string;
  evidenceChecksum: string | null;
  evidenceObjectKey: string | null;
  downloadedSha256: string | null;
  downloadedBytes: number | null;
  checksumMatchesEvidence: boolean;
  exists: boolean;
  sqlBytes: number | null;
  connections: number;
  endpointOk: boolean;
  latestRecoveryReference: boolean;
  protected: boolean;
  applicationDependency: string;
};

async function listDatabases(sql: postgres.Sql) {
  const rows = await sql`
    select datname::text as name, pg_database_size(datname)::bigint as bytes
    from pg_database order by datname
  `;
  return rows.map((row) => ({ name: String(row.name), bytes: Number(row.bytes) }));
}

async function main() {
  const approvals = { ...assertCleanupAndRestoreApprovals(), parser: assertPhase64d2c1rApproval("parser").expected };
  const restoreUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim();
  const testPooledUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!restoreUrl || !testPooledUrl) throw new Error("restore or pooled TEST url missing");
  const restoreIdentity = parseEndpointIdentity(restoreUrl);
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  const testHost = parseEndpointIdentity(process.env.TEST_DATABASE_DIRECT_URL!).hostFingerprint;
  if ([primaryHost, testHost, restoreIdentity.hostFingerprint].some((host) => host.includes("dark-tooth"))) {
    throw new Error("obsolete endpoint");
  }
  if (CLEANUP_ALLOWLIST.some((row) => row.name === restoreIdentity.databaseName)) {
    throw new Error("cleanup connection must not use a database that is being deleted");
  }
  const { primary, test } = openPrimaryAndTestTargets();
  const restore = postgres(restoreUrl, { max: 1, idle_timeout: 20, connect_timeout: 45, onnotice: () => undefined });
  try {
    const retry = async <T>(query: () => Promise<T>): Promise<T> => {
      let last: unknown;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          return await query();
        } catch (error) {
          last = error;
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
      throw last;
    };
    const queryPooled = async () => {
      let last: unknown;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const client = postgres(testPooledUrl, { max: 1, idle_timeout: 5, connect_timeout: 45, onnotice: () => undefined });
        try {
          const rows = await client`select current_database() as db`;
          await client.end({ timeout: 5 });
          return rows;
        } catch (error) {
          last = error;
          await client.end({ timeout: 5 }).catch(() => undefined);
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
      throw last;
    };
    const testDirect = await retry(() => test.sql`select current_database() as db`);
    const pooledDb = await queryPooled();
    const maintenanceDb = await restore`select current_database() as db`;
    if (String(maintenanceDb[0]?.db) !== restoreIdentity.databaseName) throw new Error("restore session database mismatch");
    const counts = await primary.sql`
      select
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from core.teams where team_kind = 'club') as clubs,
        (select count(*)::int from core.teams where team_kind = 'national') as national_teams,
        (select count(*)::int from ingestion.source_provenance) as provenance,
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
    const footballOk = Number(counts[0]?.matches) === EXPECTED.matches
      && Number(counts[0]?.clubs) === EXPECTED.clubs
      && Number(counts[0]?.national_teams) === EXPECTED.nationalTeams
      && Number(counts[0]?.provenance) === EXPECTED.provenance
      && Math.abs(Number(counts[0]?.database_bytes) - EXPECTED.primarySqlBytes) <= PAGE_DRIFT_BYTES;
    const [primaryDbs, testDbs, restoreDbs] = await Promise.all([
      listDatabases(primary.sql),
      listDatabases(test.sql),
      listDatabases(restore),
    ]);
    const inventory = dedupeInventory([
      ...primaryDbs.map((row) => ({ endpoint: "primary", ...row })),
      ...testDbs.map((row) => ({ endpoint: "test", ...row })),
      ...restoreDbs.map((row) => ({ endpoint: "restore", ...row })),
    ]);
    assertBackupsBucketPrivate();
    const verifications: Verification[] = [];
    for (const candidate of CLEANUP_ALLOWLIST) {
      const decision = cleanupTargetDecision({ name: candidate.name, hostFingerprint: restoreIdentity.hostFingerprint });
      const evidence = JSON.parse(await readFile(join(process.cwd(), candidate.evidence), "utf8")) as {
        objectKey?: string;
        checksumSha256?: string;
      };
      const downloaded = await downloadBackupObject(candidate.objectKey);
      const sha = createHash("sha256").update(downloaded.body).digest("hex");
      await mkdir(join(process.cwd(), ".tmp", "phase64d2c1r"), { recursive: true });
      await writeFile(join(process.cwd(), ".tmp", "phase64d2c1r", `${candidate.name}.dump`), downloaded.body);
      const connections = await restore`
        select count(*)::int as c from pg_stat_activity where datname = ${candidate.name}
      `;
      const row = restoreDbs.find((item) => item.name === candidate.name);
      verifications.push({
        name: candidate.name,
        objectKey: candidate.objectKey,
        evidenceFile: candidate.evidence,
        evidenceChecksum: evidence.checksumSha256 ?? null,
        evidenceObjectKey: evidence.objectKey ?? null,
        downloadedSha256: sha,
        downloadedBytes: downloaded.body.byteLength,
        checksumMatchesEvidence: sha === candidate.sha256 && sha === evidence.checksumSha256 && evidence.objectKey === candidate.objectKey,
        exists: Boolean(row),
        sqlBytes: row?.bytes ?? null,
        connections: Number(connections[0]?.c ?? 0),
        endpointOk: decision.ok,
        latestRecoveryReference: false,
        protected: (PROTECTED_DATABASES as readonly string[]).includes(candidate.name),
        applicationDependency: "Historical restore scripts name this database. The running app does not connect to it.",
      });
    }
    const blocked = verifications.filter((row) => !row.checksumMatchesEvidence || !row.endpointOk || row.connections > 0 || row.protected || row.latestRecoveryReference);
    const missing = verifications.filter((row) => !row.exists);
    const ready = verifications.filter((row) => row.exists && !blocked.includes(row));
    const planNames = ready.map((row) => row.name);
    const foreign = planNames.filter((name) => !CLEANUP_ALLOWLIST.some((row) => row.name === name));
    const preflight = {
      phase: "6.4d.2c.1-r",
      at: new Date().toISOString(),
      execute,
      approvals,
      console: {
        freshReading: false,
        requiredValues: [
          "current Neon plan",
          "current compute usage",
          "current compute limit",
          "displayed storage and whether it is branch-specific or project-wide",
          "branch count",
          "TEST branch expiration",
          "restore branch expiration",
        ],
        historicalPlan: { name: "Free", monthlyUsd: 0, storage: "1 decimal GB", computeHours: 100, branches: 10, autoscaling: "0.25-2 CU" },
        historicalComputeHoursNotCurrent: 3.65,
      },
      targets: {
        primaryHost,
        testHost,
        restoreHost: restoreIdentity.hostFingerprint,
        maintenanceDatabase: String(maintenanceDb[0]?.db),
        testDirect: String(testDirect[0]?.db),
        testPooled: String(pooledDb[0]?.db),
      },
      baseline: {
        footballOk,
        matches: Number(counts[0]?.matches),
        primarySqlBytes: Number(counts[0]?.database_bytes),
        uuidDigests: digests[0],
      },
      inventoryBytes: inventory.totalBytes,
      allowlist: CLEANUP_ALLOWLIST.map((row) => row.name),
      protected: PROTECTED_DATABASES,
      verifications,
      deletionPlan: planNames,
      foreignNamesInPlan: foreign,
      blocked: blocked.map((row) => row.name),
      alreadyAbsent: missing.map((row) => row.name),
    };
    await mkdir(OPS, { recursive: true });
    await writeFile(join(OPS, "phase64d2c1r-cleanup-preflight.json"), JSON.stringify(preflight, null, 2));
    await writeFile(join(OPS, "phase64d2c1r-backup-verification.json"), JSON.stringify({ phase: "6.4d.2c.1-r", verifications }, null, 2));
    await writeFile(join(OPS, "phase64d2c1r-database-inventory.json"), JSON.stringify({
      phase: "6.4d.2c.1-r",
      stage: "before_cleanup",
      totalSqlBytes: inventory.totalBytes,
      databases: inventory.unique,
    }, null, 2));
    const canExecute = execute && footballOk && blocked.length === 0 && foreign.length === 0
      && String(testDirect[0]?.db) === "neondb" && String(pooledDb[0]?.db) === "neondb";
    const deleted: string[] = [];
    if (canExecute) {
      for (const name of planNames) {
        const again = cleanupTargetDecision({ name, hostFingerprint: parseEndpointIdentity(restoreUrl).hostFingerprint });
        if (!again.ok || !/^[a-z0-9_]+$/.test(name)) {
          await writeEvidence(deleted, name, "stopped_before_drop");
          throw new Error(`refusing deletion of ${name}`);
        }
        const still = await restore`select 1 as ok from pg_database where datname = ${name}`;
        const liveConnections = await restore`select count(*)::int as c from pg_stat_activity where datname = ${name}`;
        if (!still[0]) {
          deleted.push(name);
          await writeEvidence(deleted, name, "already_absent");
          continue;
        }
        if (Number(liveConnections[0]?.c ?? 0) > 0) {
          await writeEvidence(deleted, name, "stopped_active_connections");
          throw new Error(`active connections on ${name}`);
        }
        await restore.unsafe(`DROP DATABASE ${name}`);
        const gone = await restore`select 1 as ok from pg_database where datname = ${name}`;
        if (gone[0]) {
          await writeEvidence(deleted, name, "drop_failed");
          throw new Error(`database still present after drop: ${name}`);
        }
        deleted.push(name);
        await writeEvidence(deleted, name, "deleted");
      }
    }
    const afterRestoreDbs = await listDatabases(restore);
    const after = dedupeInventory([
      ...primaryDbs.map((row) => ({ endpoint: "primary", ...row })),
      ...testDbs.map((row) => ({ endpoint: "test", ...row })),
      ...afterRestoreDbs.map((row) => ({ endpoint: "restore", ...row })),
    ]);
    const reclaimed = inventory.totalBytes - after.totalBytes;
    const primaryBytes = Number(counts[0]?.database_bytes);
    const measuredInventory = execute ? after.totalBytes : inventory.totalBytes;
    const projection = projectCapacity({
      inventoryBytes: measuredInventory,
      authorizedGrowthBytes: MAX_TEST_SQL_BYTES,
      projectedRestoreBytes: primaryBytes,
    });
    const survivors = CLEANUP_ALLOWLIST.filter((row) => afterRestoreDbs.some((item) => item.name === row.name));
    const capacity = {
      phase: "6.4d.2c.1-r",
      at: new Date().toISOString(),
      formula: "projected = inventory + test growth + restore projection; stressed = ceil(projected * 1.5); limit = 1000000000",
      inventoryBytes: measuredInventory,
      projectedRestoreBytes: primaryBytes,
      authorizedTestGrowthBytes: MAX_TEST_SQL_BYTES,
      ...projection,
      projectedIfAllowlistRemoved: projectCapacity({
        inventoryBytes: inventory.totalBytes - ready.reduce((sum, row) => sum + (row.sqlBytes ?? 0), 0),
        authorizedGrowthBytes: MAX_TEST_SQL_BYTES,
        projectedRestoreBytes: primaryBytes,
      }),
      minimumReclamationBytes: minimumReclamationBytes(projection.projectedBytes),
      stressedOverageBytes: Math.max(0, -projection.stressedReserveBytes),
      stressedOverageIsNotTheReclamation: true,
      restoreFitsCeiling: primaryBytes <= MAX_PROJECTED_RESTORE_BYTES,
      allowlistSurvivors: survivors.map((row) => row.name),
      createRestoreDatabase: execute && footballOk && blocked.length === 0 && survivors.length === 0
        && projection.accepted && primaryBytes <= MAX_PROJECTED_RESTORE_BYTES,
      consoleFreshReading: false,
      sqlIsNotBillableStorage: true,
    };
    await writeFile(join(OPS, "phase64d2c1r-capacity-evidence.json"), JSON.stringify(capacity, null, 2));
    await writeFile(join(OPS, "phase64d2c1r-database-inventory.json"), JSON.stringify({
      phase: "6.4d.2c.1-r",
      stage: execute ? "after_cleanup" : "dry_run_inventory_unchanged",
      beforeSqlBytes: inventory.totalBytes,
      afterSqlBytes: after.totalBytes,
      reclaimedSqlBytes: execute ? reclaimed : 0,
      databases: execute ? after.unique : inventory.unique,
    }, null, 2));
    if (!execute) {
      await writeFile(join(OPS, "phase64d2c1r-cleanup-evidence.json"), JSON.stringify({
        phase: "6.4d.2c.1-r",
        execute: false,
        deleted: [],
        deletionPlan: planNames,
        alreadyAbsent: missing.map((row) => row.name),
        r2ObjectsDeleted: [],
      }, null, 2));
    }
    console.log(JSON.stringify({
      ok: !execute || (deleted.length === planNames.length && blocked.length === 0),
      execute,
      footballOk,
      blocked: blocked.map((row) => row.name),
      plan: planNames,
      deleted,
      reclaimed: execute ? reclaimed : 0,
      stressedReserveBytes: projection.stressedReserveBytes,
      minimumReclamationBytes: capacity.minimumReclamationBytes,
      createRestoreDatabase: capacity.createRestoreDatabase,
    }));
    if (blocked.length > 0 || !footballOk) process.exit(2);
  } finally {
    await primary.end();
    await test.end();
    await restore.end({ timeout: 5 });
  }
}

async function writeEvidence(deleted: string[], current: string, status: string) {
  await writeFile(join(OPS, "phase64d2c1r-cleanup-evidence.json"), JSON.stringify({
    phase: "6.4d.2c.1-r",
    at: new Date().toISOString(),
    status,
    current,
    deleted,
    remainingAllowlist: CLEANUP_ALLOWLIST.map((row) => row.name).filter((name) => !deleted.includes(name)),
    r2ObjectsDeleted: [],
  }, null, 2));
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
