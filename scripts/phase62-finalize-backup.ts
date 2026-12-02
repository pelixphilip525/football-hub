import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import {
  prepareDatabaseBackup,
  verifyBackupObjectChecksum,
} from "../src/lib/ingestion/backup-ops";
import {
  coverageByCompetition,
  dbSnapshot,
  websiteStadiumCityCoverage,
} from "./phase62/import-helpers";

async function main() {
  if (process.env.OWNER_BACKUP_UPLOAD_APPROVAL !== "YES") {
    console.log(JSON.stringify({ ok: false, message: "OWNER_BACKUP_UPLOAD_APPROVAL=YES required" }));
    process.exit(2);
  }

  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: process.env.DATABASE_URL!.trim(),
    directUrl: process.env.DATABASE_DIRECT_URL!.trim(),
  });

  try {
    await primary.sql`
      update core.competitions
      set slug = 'super-lig', updated_at = now()
      where slug = 's-per-lig'
    `;
    await primary.sql`
      update core.entity_registry
      set slug = 'super-lig',
          canonical_key = 'competition:super-lig',
          updated_at = now()
      where canonical_key = 'competition:s-per-lig'
    `;

    const snap = await dbSnapshot(primary.sql);
    const per = await coverageByCompetition(primary.sql);
    const meta = await websiteStadiumCityCoverage(primary.sql);

    const prepared = await prepareDatabaseBackup({
      connectionString: primary.directUrl,
      label: "phase62-post-repair-final",
      source: "neon_primary",
      databaseBytes: snap.databaseBytes,
      migrationHashes: snap.migrationHashes,
      uploadToR2: true,
      ownerUploadApproval: true,
    });
    const body = await readFile(prepared.localDumpPath);
    const verify = createHash("sha256").update(body).digest("hex");
    const downloadVerification = await verifyBackupObjectChecksum({
      objectKey: prepared.objectKey,
      expectedSha256: prepared.manifest.checksum,
    });
    const backup = {
      ok: verify === prepared.manifest.checksum && downloadVerification.ok,
      objectKey: prepared.objectKey,
      checksumSha256: prepared.manifest.checksum,
      byteSize: prepared.manifest.byteSize,
      uploaded: prepared.uploaded,
      downloadVerification,
      backupRecoverable: false,
      restorePlan:
        "Isolated restore on a new DB name; do not overwrite prior restore DBs. Mark recoverable only after restore succeeds.",
    };
    await writeFile(
      join(process.cwd(), "docs/ops/phase62-backup-evidence.json"),
      JSON.stringify(backup, null, 2),
    );

    const evidencePath = join(process.cwd(), "docs/ops/phase62-import-evidence.json");
    const evidence = JSON.parse(await readFile(evidencePath, "utf8")) as Record<string, unknown>;
    evidence.finalCounts = snap.counts;
    evidence.perCompetitionCoverage = per;
    evidence.metaCoverage = meta;
    evidence.backup = backup;
    evidence.identityRepair = {
      evidence: "docs/ops/phase62-competition-identity-repair.json",
      germanBundesligaRestored: true,
      austrianBundesligaSplit: true,
      saudiDuplicateArchived: true,
      superLigSlugNormalized: "super-lig",
    };
    evidence.completedAt = new Date().toISOString();
    evidence.storageBytesFinal = snap.databaseBytes;
    await writeFile(evidencePath, JSON.stringify(evidence, null, 2));

    console.log(JSON.stringify({ ok: true, finalCounts: snap.counts, backup, meta }, null, 2));
  } finally {
    await primary.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
