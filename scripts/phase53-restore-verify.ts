/**
 * Phase 5.3 — download verified R2 backup and restore into empty disposable DB.
 * Never restores over primary or phase3-migration-test.
 * Never prints credentials.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import {
  assertRestoreTargetGate,
  withDatabaseName,
} from "../src/lib/ingestion/restore-target";
import {
  assertBackupsBucketPrivate,
  downloadBackupObject,
} from "../src/lib/storage/backup-upload";
import { resetDbCache, getDb } from "../src/lib/db/client";
import { countries } from "../src/lib/db/schema";

const OBJECT_KEY = "postgres/2026-12-01/phase53-primary.dump";
const MANIFEST_KEY = "postgres/2026-12-01/phase53-primary.manifest.json";
const EXPECTED_SHA256 =
  "9b2d90863100c359d3870b53c84d83d39cd910189772375f52b1f36f1b856fa0";
const EXPECTED_BYTE_SIZE = 266486;
const APP_SCHEMAS = [
  "app",
  "core",
  "matches",
  "statistics",
  "history",
  "ingestion",
  "system",
] as const;
const ALL_SCHEMAS = [...APP_SCHEMAS, "drizzle"] as const;

const EXPECTED_MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
];

function sanitizeRestoreOutput(text: string): string {
  return text
    .replace(/postgresql:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/postgres:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/npg_[A-Za-z0-9]+/g, "[REDACTED]")
    .slice(0, 8000);
}

async function ensureEmptyRestoreDatabase(input: {
  adminUrl: string;
  databaseName: string;
}): Promise<{ created: boolean; wasEmpty: boolean; preTableCount: number }> {
  const admin = postgres(input.adminUrl, {
    max: 1,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  try {
    const existing = await admin`
      select 1 as ok from pg_database where datname = ${input.databaseName} limit 1
    `;
    let created = false;
    if (!existing[0]) {
      // CREATE DATABASE cannot run in a transaction / prepared pipeline.
      await admin.unsafe(`CREATE DATABASE ${input.databaseName}`);
      created = true;
    }

    const targetUrl = withDatabaseName(input.adminUrl, input.databaseName);
    const target = postgres(targetUrl, {
      max: 1,
      idle_timeout: 20,
      connect_timeout: 30,
      onnotice: () => undefined,
    });
    try {
      const rows = await target`
        select count(*)::int as c
        from information_schema.tables
        where table_schema in (
          'app','core','matches','statistics','history','ingestion','system','drizzle'
        )
          and table_type = 'BASE TABLE'
      `;
      const preTableCount = Number(rows[0]?.c ?? 0);
      if (preTableCount > 0) {
        throw new Error(
          `Refuse restore: target database is not empty (application/drizzle tables=${preTableCount})`,
        );
      }
      return { created, wasEmpty: true, preTableCount };
    } finally {
      await target.end({ timeout: 5 });
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
}

async function main() {
  const tools = checkPgTools(18);
  if (!tools.ok) {
    console.log(JSON.stringify({ ok: false, stage: "pg_tools", tools }, null, 2));
    process.exit(2);
  }

  const gate = assertRestoreTargetGate();
  if (!gate.ok) {
    console.log(JSON.stringify({ ok: false, stage: "restore_target_gate", gate }, null, 2));
    process.exit(2);
  }

  assertBackupsBucketPrivate();

  const adminUrl = process.env.RESTORE_DATABASE_DIRECT_URL!.trim();
  const restoreUrl = withDatabaseName(adminUrl, gate.expectedDatabaseName);

  // Live identity probe (host fingerprints already gated)
  const adminProbe = postgres(adminUrl, {
    max: 1,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  let adminServerVersion = "";
  try {
    const v = await adminProbe`select version() as v, current_database() as db`;
    adminServerVersion = String(v[0]?.v ?? "").slice(0, 80);
    if (String(v[0]?.db) === "football_hub_restore_verify") {
      // Admin URL should typically point at neondb for CREATE DATABASE.
      // Allow if already pointing at restore DB, but emptiness check still applies.
    }
  } finally {
    await adminProbe.end({ timeout: 5 });
  }

  const empty = await ensureEmptyRestoreDatabase({
    adminUrl,
    databaseName: gate.expectedDatabaseName,
  });

  const tempDir = await mkdtemp(join(tmpdir(), "fh-pg-restore-"));
  const dumpPath = join(tempDir, "phase53-primary.dump");
  const manifestPath = join(tempDir, "phase53-primary.manifest.json");
  const evidencePath = join(tempDir, "restore-evidence.json");

  const downloadStarted = Date.now();
  const dumpObj = await downloadBackupObject(OBJECT_KEY);
  const dumpSha = createHash("sha256").update(dumpObj.body).digest("hex");
  await writeFile(dumpPath, dumpObj.body);

  let manifest: Record<string, unknown> | null = null;
  try {
    const manObj = await downloadBackupObject(MANIFEST_KEY);
    await writeFile(manifestPath, manObj.body);
    manifest = JSON.parse(manObj.body.toString("utf8")) as Record<string, unknown>;
  } catch {
    manifest = null;
  }

  const listing = spawnSync("pg_restore", ["--list", dumpPath], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  const listText = listing.stdout || "";
  const tableLines = listText
    .split("\n")
    .filter((line) => /\bTABLE\b/.test(line) && !/\bTABLE DATA\b/.test(line));
  const dumpHasMigrations = listText.includes("__drizzle_migrations");

  if (
    dumpSha !== EXPECTED_SHA256 ||
    dumpObj.body.byteLength !== EXPECTED_BYTE_SIZE ||
    listing.status !== 0 ||
    !dumpHasMigrations ||
    tableLines.length < 79
  ) {
    await rm(tempDir, { recursive: true, force: true });
    console.log(
      JSON.stringify(
        {
          ok: false,
          stage: "backup_retrieval",
          objectKey: OBJECT_KEY,
          byteSize: dumpObj.body.byteLength,
          expectedByteSize: EXPECTED_BYTE_SIZE,
          checksumSha256: dumpSha,
          expectedSha256: EXPECTED_SHA256,
          dumpListOk: listing.status === 0,
          tableCount: tableLines.length,
          hasDrizzleMigrations: dumpHasMigrations,
        },
        null,
        2,
      ),
    );
    process.exit(1);
  }

  const restoreStarted = new Date();
  const t0 = performance.now();
  const restore = spawnSync(
    "pg_restore",
    [
      "--no-owner",
      "--no-acl",
      "--exit-on-error",
      "--verbose",
      "--dbname",
      restoreUrl,
      dumpPath,
    ],
    { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 },
  );
  const restoreMs = performance.now() - t0;
  const restoreEnded = new Date();

  if (restore.status !== 0) {
    await rm(tempDir, { recursive: true, force: true });
    console.log(
      JSON.stringify(
        {
          ok: false,
          stage: "pg_restore",
          backupRecoverable: false,
          exitCode: restore.status,
          stderr: sanitizeRestoreOutput(restore.stderr || ""),
          stdout: sanitizeRestoreOutput(restore.stdout || ""),
          restoreMs: Number(restoreMs.toFixed(2)),
        },
        null,
        2,
      ),
    );
    process.exit(1);
  }

  const sql = postgres(restoreUrl, {
    max: 2,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });

  let verification: Record<string, unknown>;
  try {
    const schemaRows = await sql`
      select schema_name
      from information_schema.schemata
      where schema_name in (
        'app','core','matches','statistics','history','ingestion','system','drizzle'
      )
      order by 1
    `;
    const schemas = schemaRows.map((r) => String(r.schema_name));

    const appTables = await sql`
      select count(*)::int as c
      from information_schema.tables
      where table_schema in (
        'app','core','matches','statistics','history','ingestion','system'
      )
        and table_type = 'BASE TABLE'
    `;
    const drizzleTables = await sql`
      select count(*)::int as c
      from information_schema.tables
      where table_schema = 'drizzle' and table_type = 'BASE TABLE'
    `;
    const totalTables =
      Number(appTables[0]?.c ?? 0) + Number(drizzleTables[0]?.c ?? 0);

    const migrations = await sql`
      select id, hash, created_at
      from drizzle.__drizzle_migrations
      order by created_at
    `;
    const migrationHashes = migrations.map((m) => String(m.hash));
    const migrationsMatch =
      migrationHashes.length === EXPECTED_MIGRATION_HASHES.length &&
      EXPECTED_MIGRATION_HASHES.every((h, i) => migrationHashes[i] === h);

    const indexCount = await sql`
      select count(*)::int as c
      from pg_indexes
      where schemaname in (
        'app','core','matches','statistics','history','ingestion','system'
      )
    `;
    const fkCount = await sql`
      select count(*)::int as c
      from information_schema.table_constraints
      where constraint_type = 'FOREIGN KEY'
        and table_schema in (
          'app','core','matches','statistics','history','ingestion','system'
        )
    `;
    const pkCount = await sql`
      select count(*)::int as c
      from information_schema.table_constraints
      where constraint_type = 'PRIMARY KEY'
        and table_schema in (
          'app','core','matches','statistics','history','ingestion','system'
        )
    `;
    const uniqueCount = await sql`
      select count(*)::int as c
      from information_schema.table_constraints
      where constraint_type = 'UNIQUE'
        and table_schema in (
          'app','core','matches','statistics','history','ingestion','system'
        )
    `;
    const seqCount = await sql`
      select count(*)::int as c
      from information_schema.sequences
      where sequence_schema in (
        'app','core','matches','statistics','history','ingestion','system'
      )
    `;

    const rowCounts = await sql`
      select
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.teams) as teams,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from system.api_quota_groups) as quota_groups,
        (select count(*)::int from core.entity_registry) as entity_registry
    `;

    const sizeRows = await sql`select pg_database_size(current_database())::bigint as bytes`;
    const restoredBytes = Number(sizeRows[0]?.bytes ?? 0);

    // Application repository connectivity against restore target
    process.env.DATABASE_URL = restoreUrl;
    process.env.DATABASE_URL_POOLED = restoreUrl;
    process.env.DATABASE_DIRECT_URL = restoreUrl;
    resetDbCache();
    const db = getDb();
    const repoSample = await db.select().from(countries).limit(5);

    const dataFingerprint = createHash("sha256")
      .update(
        JSON.stringify({
          countries: Number(rowCounts[0]?.countries ?? 0),
          teams: Number(rowCounts[0]?.teams ?? 0),
          matches: Number(rowCounts[0]?.matches ?? 0),
          quota_groups: Number(rowCounts[0]?.quota_groups ?? 0),
          entity_registry: Number(rowCounts[0]?.entity_registry ?? 0),
          migrationHashes,
        }),
      )
      .digest("hex");

    const schemaOk =
      ALL_SCHEMAS.every((s) => schemas.includes(s)) &&
      Number(appTables[0]?.c ?? 0) === 78 &&
      Number(drizzleTables[0]?.c ?? 0) >= 1 &&
      totalTables >= 79 &&
      migrationsMatch &&
      Number(indexCount[0]?.c ?? 0) > 0 &&
      Number(fkCount[0]?.c ?? 0) > 0 &&
      Number(pkCount[0]?.c ?? 0) > 0;

    verification = {
      schemas,
      applicationTableCount: Number(appTables[0]?.c ?? 0),
      drizzleTableCount: Number(drizzleTables[0]?.c ?? 0),
      totalTables,
      migrationHashes,
      migrationsMatch,
      indexCount: Number(indexCount[0]?.c ?? 0),
      foreignKeyCount: Number(fkCount[0]?.c ?? 0),
      primaryKeyCount: Number(pkCount[0]?.c ?? 0),
      uniqueConstraintCount: Number(uniqueCount[0]?.c ?? 0),
      sequenceCount: Number(seqCount[0]?.c ?? 0),
      representativeRowCounts: {
        countries: Number(rowCounts[0]?.countries ?? 0),
        teams: Number(rowCounts[0]?.teams ?? 0),
        matches: Number(rowCounts[0]?.matches ?? 0),
        quota_groups: Number(rowCounts[0]?.quota_groups ?? 0),
        entity_registry: Number(rowCounts[0]?.entity_registry ?? 0),
      },
      dataFingerprint,
      restoredDatabaseBytes: restoredBytes,
      repositoryConnectivity: true,
      repositorySampleRows: repoSample.length,
      schemaOk,
    };

    const backupRecoverable = schemaOk === true;
    const evidence = {
      version: 1,
      objectKey: OBJECT_KEY,
      manifestKey: MANIFEST_KEY,
      checksumSha256: dumpSha,
      byteSize: dumpObj.body.byteLength,
      backupCreatedAt: manifest?.createdAt ?? null,
      restoreVerifiedAt: restoreEnded.toISOString(),
      restoreStartedAt: restoreStarted.toISOString(),
      restoreDurationMs: Number(restoreMs.toFixed(2)),
      downloadDurationMs: Date.now() - downloadStarted,
      restoreTarget: {
        branchName: gate.expectedBranchName,
        databaseName: gate.expectedDatabaseName,
        hostFingerprint: gate.restore.hostFingerprint,
        adminHostFingerprint: gate.admin.hostFingerprint,
        distinctFromProduction: true,
        distinctFromTest: true,
      },
      emptyBeforeRestore: empty,
      adminServerVersion,
      verification,
      backupRecoverable,
      warnings: [
        Number(appTables[0]?.c ?? 0) === 78
          ? null
          : `application table count ${appTables[0]?.c} != 78`,
        migrationsMatch ? null : "migration hashes diverge from backup-time baseline",
        "Row counts reflect backup-time snapshot; do not assume equality with current primary",
      ].filter(Boolean),
      manifestPresent: Boolean(manifest),
      tools,
    };

    await writeFile(evidencePath, JSON.stringify(evidence, null, 2));

    console.log(JSON.stringify({ ok: backupRecoverable, ...evidence }, null, 2));
    if (!backupRecoverable) process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
    resetDbCache();
    await rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
