/**
 * Phase 5.2 — prepare production-compatible backup command / local dump.
 *
 * Default: fail-closed tool check + print redacted dump/restore argv (no dump).
 * With --execute-local: runs pg_dump against DIRECT URL (TEST or PRIMARY via flag).
 * With --upload: requires OWNER_BACKUP_UPLOAD_APPROVAL=YES (still needs --execute-local).
 *
 * Never prints credentials. Never restores over primary.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import {
  buildIsolatedRestorePlan,
  buildPgDumpArgs,
  buildPgRestoreArgs,
  cleanupBackupTemp,
  prepareDatabaseBackup,
  verifyBackupObjectChecksum,
} from "../src/lib/ingestion/backup-ops";
import { assertIsolatedTestBranchGate, getTestBranchUrls } from "../src/lib/db/test-branch";
import { getDirectDatabaseUrl } from "../src/lib/db/urls";
import { assertBackupsBucketPrivate } from "../src/lib/storage/backup-upload";
import { R2_BUCKET_ACCESS, R2_BUCKET_DEFAULTS } from "../src/lib/storage/buckets";

function endpointFingerprint(connectionString: string): string {
  try {
    const u = new URL(connectionString);
    return `${u.protocol}//${u.hostname}${u.pathname}`;
  } catch {
    return "[unparseable-endpoint]";
  }
}

function inspectDumpListing(dumpPath: string): {
  ok: boolean;
  tableCount: number;
  hasDrizzleMigrations: boolean;
  schemas: string[];
} {
  const listed = spawnSync("pg_restore", ["--list", dumpPath], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (listed.status !== 0) {
    return { ok: false, tableCount: 0, hasDrizzleMigrations: false, schemas: [] };
  }
  const text = listed.stdout || "";
  const tableLines = text
    .split("\n")
    .filter((line) => /\bTABLE\b/.test(line) && !/\bTABLE DATA\b/.test(line));
  const schemas = [
    ...new Set(
      tableLines
        .map((line) => {
          const m = line.match(/\bTABLE\s+(\w+)\s+/);
          return m?.[1] ?? null;
        })
        .filter((s): s is string => Boolean(s)),
    ),
  ].sort();
  const hasDrizzleMigrations = text.includes("__drizzle_migrations");
  return {
    ok: true,
    tableCount: tableLines.length,
    hasDrizzleMigrations,
    schemas,
  };
}

function redactArgv(args: string[]): string[] {
  return args.map((a) =>
    /postgres(ql)?:\/\//i.test(a) || a.includes("@") ? "[REDACTED_DATABASE_URL]" : a,
  );
}

async function main() {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const executeLocal = args.has("--execute-local");
  const upload = args.has("--upload");
  const usePrimary = args.has("--primary");
  const verifyDownload = args.has("--verify-download");
  const keepTemp = args.has("--keep-temp");
  const labelArg = argv.find((a) => a.startsWith("--label="))?.slice("--label=".length);
  const backupLabel =
    labelArg && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(labelArg)
      ? labelArg
      : usePrimary
        ? "phase53-primary"
        : "phase53-test";
  if (labelArg && backupLabel !== labelArg) {
    console.log(
      JSON.stringify({
        ok: false,
        message: "Invalid --label (use alphanumeric, underscore, hyphen; max 64)",
      }),
    );
    process.exit(2);
  }
  const tools = checkPgTools(18);
  const restorePlan = buildIsolatedRestorePlan();
  assertBackupsBucketPrivate();

  if (!tools.ok) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          backupOpsAllowed: false,
          tools,
          installRequirements: tools.installRequirements,
          restorePlan,
          note: "Stop: do not substitute plain SQL for recoverable custom-format backup",
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }

  const placeholderOut = "/path/to/football-hub.dump";
  const sampleDump = buildPgDumpArgs({
    connectionString: "postgresql://USER:PASS@HOST/DB?sslmode=require",
    outputPath: placeholderOut,
  });
  const sampleRestore = buildPgRestoreArgs({
    connectionString: "postgresql://USER:PASS@HOST/DISPOSABLE?sslmode=require",
    dumpPath: placeholderOut,
  });

  if (!executeLocal) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: "command_preview",
          tools,
          pg_dump: { command: sampleDump.command, args: redactArgv(sampleDump.args) },
          pg_restore: {
            command: sampleRestore.command,
            args: redactArgv(sampleRestore.args),
          },
          uploadRequires: "OWNER_BACKUP_UPLOAD_APPROVAL=YES and --execute-local --upload",
          restorePlan,
          note: "Re-run with --execute-local [--primary] to create a local dump; --upload waits for owner approval env",
        },
        null,
        2,
      ),
    );
    return;
  }

  let connectionString: string;
  let source: "neon_primary" | "neon_test_branch";
  if (usePrimary) {
    connectionString = getDirectDatabaseUrl();
    source = "neon_primary";
    if (process.env.OWNER_BACKUP_DUMP_APPROVAL !== "YES") {
      console.log(
        JSON.stringify({
          ok: false,
          message: "Primary dump requires OWNER_BACKUP_DUMP_APPROVAL=YES",
        }),
      );
      process.exit(2);
    }
  } else {
    const gate = assertIsolatedTestBranchGate();
    if (!gate.ok) {
      console.log(JSON.stringify({ ok: false, code: gate.code, message: gate.message }));
      process.exit(2);
    }
    connectionString = getTestBranchUrls().direct;
    source = "neon_test_branch";
  }

  if (upload && process.env.OWNER_BACKUP_UPLOAD_APPROVAL !== "YES") {
    console.log(
      JSON.stringify({
        ok: false,
        message: "R2 upload requires OWNER_BACKUP_UPLOAD_APPROVAL=YES",
      }),
    );
    process.exit(2);
  }

  let databaseBytes: number | null = null;
  let migrationHashes: string[] = [];
  let identity: {
    endpoint: string;
    database: string;
    serverVersion: string;
    applicationTableCount: number;
  };
  {
    const probe = postgres(connectionString, {
      max: 1,
      idle_timeout: 10,
      connect_timeout: 20,
      onnotice: () => undefined,
    });
    try {
      const sizeRows = await probe`select pg_database_size(current_database())::bigint as bytes`;
      databaseBytes = Number(sizeRows[0]?.bytes ?? 0);
      const mig = await probe`
        select id, hash from drizzle.__drizzle_migrations order by created_at
      `.catch(() => [] as { id: number; hash: string }[]);
      migrationHashes = mig.map((m) => String(m.hash));
      const rows = await probe`
        select current_database() as db,
               version() as version,
               (select count(*)::int
                  from information_schema.tables
                 where table_schema in ('app','core','matches','statistics','history','ingestion','system')
                   and table_type = 'BASE TABLE') as app_table_count
      `;
      identity = {
        endpoint: endpointFingerprint(connectionString),
        database: String(rows[0]?.db ?? ""),
        serverVersion: String(rows[0]?.version ?? "").slice(0, 80),
        applicationTableCount: Number(rows[0]?.app_table_count ?? 0),
      };
    } finally {
      await probe.end({ timeout: 5 });
    }
  }

  const prepared = await prepareDatabaseBackup({
    connectionString,
    label: backupLabel,
    source,
    databaseBytes,
    migrationHashes,
    uploadToR2: upload,
    ownerUploadApproval: upload,
  });

  const dumpBody = await readFile(prepared.localDumpPath);
  const verify = createHash("sha256").update(dumpBody).digest("hex");
  const dumpListing = inspectDumpListing(prepared.localDumpPath);

  let downloadVerification: { ok: boolean; actualSha256: string } | null = null;
  if (verifyDownload) {
    if (!prepared.uploaded) {
      console.log(
        JSON.stringify({
          ok: false,
          message: "--verify-download requires successful --upload",
        }),
      );
      process.exit(2);
    }
    downloadVerification = await verifyBackupObjectChecksum({
      objectKey: prepared.objectKey,
      expectedSha256: prepared.manifest.checksum,
    });
  }

  const backupRecoverable = false; // never true until isolated restore verified
  const ok =
    verify === prepared.manifest.checksum &&
    dumpListing.ok &&
    dumpListing.hasDrizzleMigrations &&
    dumpListing.tableCount >= 78 &&
    (!verifyDownload || Boolean(downloadVerification?.ok));

  console.log(
    JSON.stringify(
      {
        ok,
        mode: upload ? "local_dump_and_upload" : "local_dump",
        tools,
        primaryIdentity: identity,
        uploaded: prepared.uploaded,
        objectKey: prepared.objectKey,
        checksumSha256: prepared.manifest.checksum,
        localChecksumVerified: verify === prepared.manifest.checksum,
        downloadVerification,
        byteSize: prepared.manifest.byteSize,
        databaseBytes,
        migrationHashes,
        migrationHashCount: migrationHashes.length,
        createdAt: prepared.manifest.createdAt,
        dumpListing,
        r2Bucket: R2_BUCKET_DEFAULTS.backups,
        r2BucketAccess: R2_BUCKET_ACCESS.backups,
        localDumpPath: prepared.localDumpPath,
        localManifestPath: prepared.localManifestPath,
        restoreValidated: prepared.manifest.restoreValidated,
        backupRecoverable,
        restorePlan,
        note: prepared.uploaded
          ? "Uploaded to private football-hub-backups — restore verification still required before backupRecoverable=true"
          : "Local dump only — no R2 upload without OWNER_BACKUP_UPLOAD_APPROVAL=YES",
      },
      null,
      2,
    ),
  );

  if (!keepTemp) {
    await cleanupBackupTemp(prepared.tempDir);
  }

  if (!ok) process.exit(1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
