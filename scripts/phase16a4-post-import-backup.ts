import { loadLocalEnv } from "../src/lib/env/load-local";

loadLocalEnv();

import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { buildBackupObjectKey } from "../src/lib/ingestion/backup";
import { cleanupBackupTemp, prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";
import { headBackupObject } from "../src/lib/storage/backup-upload";

const PRODUCTION_HOST = "ep-blue-frog-bi1rmaxd";
const LABEL = "phase16a4-post-import";

async function objectExists(objectKey: string) {
  try {
    await headBackupObject(objectKey);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (process.env.OWNER_BACKUP_UPLOAD_APPROVAL !== "YES") {
    console.log(JSON.stringify({ ok: false, reason: "OWNER_BACKUP_UPLOAD_APPROVAL=YES is required" }));
    process.exit(2);
  }
  const capacity = JSON.parse(readFileSync("docs/ops/football-sync-capacity.json", "utf8")) as {
    accepted?: boolean;
    planLimitBytes?: number;
  };
  if (capacity.accepted !== true) throw new Error("Refusing backup: capacity file is not accepted");
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) throw new Error("Production database URLs are missing");
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith(PRODUCTION_HOST) || primary.identity.databaseName !== "neondb") {
      throw new Error("Refusing backup: database target is not production neondb");
    }
    const objectKey = buildBackupObjectKey({ at: new Date(), label: LABEL, format: "pg_dump_custom" });
    if (objectKey.includes("phase16a3") || await objectExists(objectKey)) {
      throw new Error("Refusing backup: object key already exists or would replace the post-migration dump");
    }
    const [counts] = await primary.sql<{
      matches: number;
      clubs: number;
      nations: number;
      players: number;
      coaches: number;
      stadiums: number;
      media: number;
      standings: number;
      migrations: number;
      admins: number;
      schedules: number;
      news: number;
      foreign_keys: number;
      sql_bytes: string;
    }[]>`
      select
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from core.teams where team_kind = 'club' and is_archived = false) as clubs,
        (select count(*)::int from core.teams where team_kind = 'national' and is_archived = false) as nations,
        (select count(*)::int from core.players where is_archived = false) as players,
        (select count(*)::int from core.coaches where is_archived = false) as coaches,
        (select count(*)::int from core.stadiums where is_archived = false) as stadiums,
        (select count(*)::int from core.media_assets) as media,
        (select count(*)::int from statistics.standings) as standings,
        (select count(*)::int from drizzle.__drizzle_migrations) as migrations,
        (select count(*)::int from jsonb_array_elements_text(coalesce((select value_json->'ids' from system.infrastructure_meta where key = 'auth.admin_supabase_user_ids'), '[]'::jsonb))) as admins,
        (select count(*)::int from system.collection_schedules where enabled = true) as schedules,
        (select count(*)::int from history.news_articles) as news,
        (select count(*)::int from pg_constraint where contype = 'f') as foreign_keys,
        pg_database_size(current_database())::text as sql_bytes
    `;
    const sqlBytes = Number(counts?.sql_bytes ?? 0);
    if (!counts || counts.matches !== 18071 || counts.clubs !== 408 || counts.nations !== 66 || counts.players !== 951 || counts.coaches !== 68 || counts.stadiums !== 224 || counts.media !== 71 || counts.standings !== 7 || counts.migrations !== 4 || counts.admins !== 1 || counts.schedules !== 0) {
      throw new Error("Refusing backup: production counts do not match the post-import baseline");
    }
    if (!(sqlBytes > 0) || (capacity.planLimitBytes != null && sqlBytes * 1.5 > capacity.planLimitBytes)) {
      throw new Error("Refusing backup: database size is outside the accepted capacity");
    }
    const hashes = await primary.sql<{ hash: string }[]>`select hash from drizzle.__drizzle_migrations order by created_at`;
    const prepared = await prepareDatabaseBackup({
      connectionString: primary.directUrl,
      label: LABEL,
      source: "neon_primary",
      databaseBytes: sqlBytes,
      migrationHashes: hashes.map((row) => row.hash),
      uploadToR2: true,
      ownerUploadApproval: true,
    });
    if (prepared.objectKey.includes("phase16a3")) {
      throw new Error("Refusing backup: object key would replace the post-migration dump");
    }
    const download = await verifyBackupObjectChecksum({
      objectKey: prepared.objectKey,
      expectedSha256: prepared.manifest.checksum,
    });
    if (!download.ok || download.actualSha256 !== prepared.manifest.checksum) {
      throw new Error("Downloaded backup checksum does not match the dump");
    }
    const evidence = {
      phase: "16A.4",
      at: prepared.manifest.createdAt,
      host,
      database: primary.identity.databaseName,
      objectKey: prepared.objectKey,
      sha256: prepared.manifest.checksum,
      byteSize: prepared.manifest.byteSize,
      uploaded: prepared.uploaded,
      downloadChecksumMatches: true,
      restoreValidated: false,
      restoreDatabaseCreated: false,
      restoreDatabaseName: null,
      neonDatabaseCreated: false,
      sqlBytes,
      migrationHashes: hashes.map((row) => row.hash),
      counts: {
        matches: counts.matches,
        clubs: counts.clubs,
        nationalTeams: counts.nations,
        players: counts.players,
        coaches: counts.coaches,
        stadiums: counts.stadiums,
        mediaAssets: counts.media,
        officialStandings: counts.standings,
        administrators: counts.admins,
        enabledSchedules: counts.schedules,
        newsArticles: counts.news,
        foreignKeys: counts.foreign_keys,
      },
    };
    await writeFile(join(process.cwd(), "docs/ops/phase16a4-post-import-backup-evidence.json"), JSON.stringify(evidence, null, 2));
    const plan = {
      approved: true,
      createBackup: false,
      objectKey: evidence.objectKey,
      sha256: evidence.sha256,
      downloadChecksumMatches: true,
      restoreValidated: false,
      restoreDatabaseCreated: false,
      reason: "Post-import dump uploaded. A local restore database name still needs approval. Do not replace postgres/2026-12-12/phase16a3-post-migration.dump.",
    };
    await writeFile(join(process.cwd(), "docs/ops/phase16a4-post-import-backup-plan.json"), JSON.stringify(plan, null, 2));
    await cleanupBackupTemp(prepared.tempDir);
    console.log(JSON.stringify({ ok: true, objectKey: evidence.objectKey, sha256: evidence.sha256, byteSize: evidence.byteSize, restoreDatabaseCreated: false }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "backup failed";
  console.log(JSON.stringify({ ok: false, reason: message }));
  process.exit(1);
});
