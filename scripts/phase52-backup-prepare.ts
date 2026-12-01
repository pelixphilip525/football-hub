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
import postgres from "postgres";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import {
  buildIsolatedRestorePlan,
  buildPgDumpArgs,
  buildPgRestoreArgs,
  cleanupBackupTemp,
  prepareDatabaseBackup,
} from "../src/lib/ingestion/backup-ops";
import { assertIsolatedTestBranchGate, getTestBranchUrls } from "../src/lib/db/test-branch";

function redactArgv(args: string[]): string[] {
  return args.map((a) =>
    /postgres(ql)?:\/\//i.test(a) || a.includes("@") ? "[REDACTED_DATABASE_URL]" : a,
  );
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const executeLocal = args.has("--execute-local");
  const upload = args.has("--upload");
  const usePrimary = args.has("--primary");
  const tools = checkPgTools(18);
  const restorePlan = buildIsolatedRestorePlan();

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
    connectionString = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL || "";
    if (!connectionString) throw new Error("DATABASE_URL_DIRECT required for --primary");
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

  let databaseBytes: number | null = null;
  let migrationHashes: string[] = [];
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
  } finally {
    await probe.end({ timeout: 5 });
  }

  const ownerUploadApproval =
    upload && process.env.OWNER_BACKUP_UPLOAD_APPROVAL === "YES";

  const prepared = await prepareDatabaseBackup({
    connectionString,
    label: usePrimary ? "phase52-primary" : "phase52-test",
    source,
    databaseBytes,
    migrationHashes,
    uploadToR2: upload,
    ownerUploadApproval,
  });

  const dumpBody = await readFile(prepared.localDumpPath);
  const verify = createHash("sha256").update(dumpBody).digest("hex");

  console.log(
    JSON.stringify(
      {
        ok: true,
        mode: upload ? "local_dump_and_upload" : "local_dump",
        uploaded: prepared.uploaded,
        objectKey: prepared.objectKey,
        checksumSha256: prepared.manifest.checksum,
        checksumVerified: verify === prepared.manifest.checksum,
        byteSize: prepared.manifest.byteSize,
        databaseBytes,
        migrationHashCount: migrationHashes.length,
        createdAt: prepared.manifest.createdAt,
        localDumpPath: prepared.localDumpPath,
        localManifestPath: prepared.localManifestPath,
        restoreValidated: prepared.manifest.restoreValidated,
        restorePlan,
        note: prepared.uploaded
          ? "Uploaded to private football-hub-backups — restore verification still required"
          : "Local dump only — no R2 upload without OWNER_BACKUP_UPLOAD_APPROVAL=YES",
      },
      null,
      2,
    ),
  );

  if (!args.has("--keep-temp")) {
    await cleanupBackupTemp(prepared.tempDir);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
