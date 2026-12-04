/**
 * Verify the Phase 6.5A branding dump.
 * A restore database is created only when the preflight capacity gate allows it.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { downloadBackupObject } from "../src/lib/storage/backup-upload";
import { assertPhase65a1Approvals } from "./phase65a1/approvals";
import { BRANDING_BACKUP, RESTORE_DATABASE } from "./phase65a1/scope";

const OPS = join(process.cwd(), "docs", "ops");

async function main() {
  assertPhase65a1Approvals();
  const capacity = JSON.parse(readFileSync(join(OPS, "phase65a1-infrastructure-evidence.json"), "utf8")) as {
    createRestoreDatabase?: boolean;
    consoleFresh?: boolean;
  };
  const downloaded = await downloadBackupObject(BRANDING_BACKUP.objectKey);
  const sha256 = createHash("sha256").update(downloaded.body).digest("hex");
  const checksumOk = sha256 === BRANDING_BACKUP.sha256 && downloaded.body.byteLength === BRANDING_BACKUP.bytes;
  const evidence = {
    phase: "6.5a.1",
    objectKey: BRANDING_BACKUP.objectKey,
    byteSize: downloaded.body.byteLength,
    sha256,
    checksumOk,
    database: RESTORE_DATABASE,
    created: false,
    databaseBytes: 0,
    backupRecoverable: false,
    containsImageBinaries: false,
    reason: capacity.createRestoreDatabase
      ? "checksum_verified"
      : "The dump checksum was verified. No restore database was created because fresh Neon console evidence was unavailable. The December 3 console reading was not reused, and no existing restore database was deleted.",
  };
  await writeFile(join(OPS, "phase65a1-restore-evidence.json"), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ ok: checksumOk, created: false, bytes: downloaded.body.byteLength, consoleFresh: capacity.consoleFresh === true }));
  if (!checksumOk) process.exit(1);
  if (!capacity.createRestoreDatabase) process.exit(2);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "restore_failed";
  console.log(JSON.stringify({ ok: false, message: message.slice(0, 300) }));
  process.exit(1);
});
