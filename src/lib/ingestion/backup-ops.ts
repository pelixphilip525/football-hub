/**
 * Production-compatible backup/restore command builders and local dump helpers.
 * Fail closed when pg_dump/pg_restore/psql are missing — never substitute plain SQL.
 */
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  BACKUP_RESTORE_REQUIREMENTS,
  DEFAULT_BACKUP_RETENTION_DAYS,
  buildBackupObjectKey,
  type BackupManifest,
} from "./backup";
import { requirePgTools, type PgToolsReport } from "./pg-tools";
import {
  assertBackupsBucketPrivate,
  downloadBackupObject,
  uploadBackupObject,
} from "@/lib/storage/backup-upload";

const APPLICATION_SCHEMAS = [
  "app",
  "core",
  "matches",
  "statistics",
  "history",
  "ingestion",
  "system",
  "drizzle",
] as const;

export type BackupPrepareInput = {
  /** Direct Neon connection URL — never logged. */
  connectionString: string;
  label: string;
  source: BackupManifest["source"];
  databaseBytes?: number | null;
  migrationHashes?: string[];
  /** When false, skips R2 upload (prepare local only). */
  uploadToR2?: boolean;
  ownerUploadApproval?: boolean;
};

export type BackupPrepareResult = {
  ok: true;
  tools: PgToolsReport;
  manifest: BackupManifest;
  localDumpPath: string;
  localManifestPath: string;
  uploaded: boolean;
  objectKey: string;
  tempDir: string;
};

/** Build argv for pg_dump custom format (-Fc). Connection via env PGPASSWORD/URI only in child. */
export function buildPgDumpArgs(input: {
  connectionString: string;
  outputPath: string;
}): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
  const schemaArgs = APPLICATION_SCHEMAS.flatMap((s) => ["--schema", s]);
  return {
    command: "pg_dump",
    args: [
      "--format=custom",
      "--no-owner",
      "--no-acl",
      "--verbose",
      ...schemaArgs,
      "--file",
      input.outputPath,
      input.connectionString,
    ],
    env: { ...process.env },
  };
}

export function buildPgRestoreArgs(input: {
  connectionString: string;
  dumpPath: string;
}): { command: string; args: string[] } {
  return {
    command: "pg_restore",
    args: [
      "--no-owner",
      "--no-acl",
      "--verbose",
      "--dbname",
      input.connectionString,
      input.dumpPath,
    ],
  };
}

export async function prepareDatabaseBackup(
  input: BackupPrepareInput,
): Promise<BackupPrepareResult> {
  const tools = requirePgTools(18);
  const tempDir = await mkdtemp(join(tmpdir(), "fh-pg-backup-"));
  const dumpPath = join(tempDir, `${input.label}.dump`);
  const manifestPath = join(tempDir, `${input.label}.manifest.json`);

  const dump = buildPgDumpArgs({
    connectionString: input.connectionString,
    outputPath: dumpPath,
  });

  const result = spawnSync(dump.command, dump.args, {
    encoding: "utf8",
    env: dump.env,
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.status !== 0) {
    await rm(tempDir, { recursive: true, force: true });
    throw new Error(
      `pg_dump failed (exit ${result.status}). stderr_length=${(result.stderr || "").length}`,
    );
  }

  const body = await readFile(dumpPath);
  const checksum = createHash("sha256").update(body).digest("hex");
  const at = new Date();
  const objectKey = buildBackupObjectKey({
    at,
    label: input.label,
    format: "pg_dump_custom",
  });

  const manifest: BackupManifest = {
    version: 1,
    createdAt: at.toISOString(),
    source: input.source,
    format: "pg_dump_custom",
    compression: "none",
    encrypted: false,
    encryptionMethod: "none",
    checksumAlgorithm: "sha256",
    checksum,
    byteSize: body.byteLength,
    r2Bucket: "football-hub-backups",
    objectKey,
    retentionDays: DEFAULT_BACKUP_RETENTION_DAYS,
    neonRestoreWindowNote:
      "Neon short restore window is interim only until a verified R2 restore succeeds",
    restoreValidated: false,
  };

  // Attach optional ops metadata without changing BackupManifest type surface in consumers
  const manifestFull = {
    ...manifest,
    databaseBytes: input.databaseBytes ?? null,
    migrationHashes: input.migrationHashes ?? [],
    schemas: [...APPLICATION_SCHEMAS],
    restoreRequirements: [...BACKUP_RESTORE_REQUIREMENTS],
  };

  await writeFile(manifestPath, JSON.stringify(manifestFull, null, 2));

  let uploaded = false;
  if (input.uploadToR2) {
    if (!input.ownerUploadApproval) {
      await rm(tempDir, { recursive: true, force: true });
      throw new Error("R2 backup upload requires explicit ownerUploadApproval");
    }
    assertBackupsBucketPrivate();
    await uploadBackupObject({
      key: objectKey,
      body,
      sha256: checksum,
      contentType: "application/vnd.postgres.dump",
      metadata: { label: input.label, source: input.source },
    });
    const manifestKey = objectKey.replace(/\.dump(\.gz)?$/, ".manifest.json");
    await uploadBackupObject({
      key: manifestKey.endsWith(".manifest.json")
        ? manifestKey
        : `${objectKey}.manifest.json`,
      body: Buffer.from(JSON.stringify(manifestFull, null, 2), "utf8"),
      sha256: createHash("sha256")
        .update(JSON.stringify(manifestFull))
        .digest("hex"),
      contentType: "application/json",
    });
    uploaded = true;
  }

  return {
    ok: true,
    tools,
    manifest,
    localDumpPath: dumpPath,
    localManifestPath: manifestPath,
    uploaded,
    objectKey,
    tempDir,
  };
}

export async function verifyBackupObjectChecksum(input: {
  objectKey: string;
  expectedSha256: string;
}): Promise<{ ok: boolean; actualSha256: string }> {
  const obj = await downloadBackupObject(input.objectKey);
  const actualSha256 = createHash("sha256").update(obj.body).digest("hex");
  return { ok: actualSha256 === input.expectedSha256, actualSha256 };
}

export type RestorePlan = {
  failClosedRules: string[];
  steps: string[];
  requiresDisposableTargetApproval: boolean;
};

export function buildIsolatedRestorePlan(): RestorePlan {
  return {
    requiresDisposableTargetApproval: true,
    failClosedRules: [
      "Target connection endpoints must differ from primary (host + database name)",
      "Refuse restore if TEST and primary URLs match",
      "Never restore over primary",
      "Never reset existing TEST branch without owner approval",
      "Require pg_restore + psql on PATH",
    ],
    steps: [
      "Owner approves disposable restore database/branch (free Neon branch preferred)",
      "Download dump + manifest from private R2; verify SHA-256",
      "pg_restore --no-owner --no-acl into disposable target",
      "Verify drizzle migration history hashes",
      "Count application tables (expect 78) and sample FK/index queries",
      "Smoke repository reads via getDb() pointed at restore target",
      "Record restoreValidated=true in ops notes; cleanup disposable target when done",
    ],
  };
}

export async function cleanupBackupTemp(tempDir: string): Promise<void> {
  await rm(tempDir, { recursive: true, force: true });
}
