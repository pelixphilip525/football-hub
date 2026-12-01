/**
 * Phase 5.1 backup readiness dry-run.
 * Does NOT dump primary. Does NOT upload production backups.
 * Verifies tooling presence and builds a sample manifest for synthetic content.
 */
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  BACKUP_RESTORE_REQUIREMENTS,
  buildBackupObjectKey,
  estimateBackupStorageCostUsd,
  type BackupManifest,
} from "../src/lib/ingestion/backup";

type Result = { name: string; ok: boolean; detail?: string };

async function main() {
  const results: Result[] = [];
  const mark = (name: string, ok: boolean, detail?: string) => {
    results.push({ name, ok, detail });
  };

  const pgDump = spawnSync("pg_dump", ["--version"], { encoding: "utf8" });
  mark(
    "pg_dump_available",
    pgDump.status === 0,
    pgDump.stdout?.trim() || pgDump.stderr?.trim() || "pg_dump not on PATH",
  );

  const dir = await mkdtemp(join(tmpdir(), "fh-backup-"));
  try {
    const payload = Buffer.from(
      JSON.stringify({ synthetic: true, phase: "5.1", rows: [{ id: 1 }] }),
      "utf8",
    );
    const dumpPath = join(dir, "synthetic.dump");
    await writeFile(dumpPath, payload);
    const checksum = createHash("sha256").update(payload).digest("hex");
    const objectKey = buildBackupObjectKey({
      at: new Date(),
      label: "phase51-synthetic-dryrun",
      format: "pg_dump_custom",
    });
    const manifest: BackupManifest = {
      version: 1,
      createdAt: new Date().toISOString(),
      source: "other",
      format: "pg_dump_custom",
      compression: "none",
      encrypted: false,
      encryptionMethod: "none",
      checksumAlgorithm: "sha256",
      checksum,
      byteSize: payload.byteLength,
      r2Bucket: "football-hub-backups",
      objectKey,
      retentionDays: 90,
      neonRestoreWindowNote: "Primary still relies on short Neon restore window until approved backup upload",
      restoreValidated: false,
    };
    const manifestPath = join(dir, "manifest.json");
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    const roundTrip = JSON.parse(await readFile(manifestPath, "utf8")) as BackupManifest;
    mark("manifest_roundtrip", roundTrip.checksum === checksum, objectKey);
    mark(
      "cost_estimate",
      true,
      `usd≈${estimateBackupStorageCostUsd({ compressedBytes: payload.byteLength, retentionDays: 90 })}`,
    );
    mark(
      "restore_checklist_documented",
      BACKUP_RESTORE_REQUIREMENTS.length >= 4,
      BACKUP_RESTORE_REQUIREMENTS.join(" | "),
    );
    mark(
      "production_upload",
      true,
      "skipped — owner approval required; dry-run only",
    );
    mark(
      "recoverable_status",
      false,
      "prepared_not_verified — no restore onto isolated target executed in this dry-run",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok && r.name !== "recoverable_status" && r.name !== "pg_dump_available");
  // pg_dump missing is a warning for readiness, not a hard script failure if manifest tools work
  console.log(
    JSON.stringify(
      {
        ok: failed.length === 0,
        backupRecoverable: false,
        backupPrepared: true,
        results,
      },
      null,
      2,
    ),
  );
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
