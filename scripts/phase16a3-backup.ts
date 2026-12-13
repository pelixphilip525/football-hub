import { loadLocalEnv } from "../src/lib/env/load-local";

loadLocalEnv();

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { cleanupBackupTemp, prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";

const PRODUCTION_HOST = "ep-blue-frog-bi1rmaxd";

async function main() {
  if (process.env.OWNER_BACKUP_UPLOAD_APPROVAL !== "YES") {
    console.log(JSON.stringify({ ok: false, reason: "OWNER_BACKUP_UPLOAD_APPROVAL=YES is required" }));
    process.exit(2);
  }
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) throw new Error("Production database URLs are missing");
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith(PRODUCTION_HOST) || primary.identity.databaseName !== "neondb") {
      throw new Error("Refusing backup: database target is not production neondb");
    }
    const [counts] = await primary.sql<{
      matches: number;
      clubs: number;
      nations: number;
      players: number;
      coaches: number;
      stadiums: number;
      media: number;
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
        (select count(*)::int from drizzle.__drizzle_migrations) as migrations,
        (select count(*)::int from jsonb_array_elements_text(coalesce((select value_json->'ids' from system.infrastructure_meta where key = 'auth.admin_supabase_user_ids'), '[]'::jsonb))) as admins,
        (select count(*)::int from system.collection_schedules) as schedules,
        (select count(*)::int from history.news_articles) as news,
        (select count(*)::int from pg_constraint where contype = 'f') as foreign_keys,
        pg_database_size(current_database())::text as sql_bytes
    `;
    if (counts?.matches !== 17817 || counts.clubs !== 404 || counts.nations !== 66 || counts.players !== 951 || counts.coaches !== 68 || counts.stadiums !== 224 || counts.media !== 71 || counts.migrations !== 4 || counts.admins !== 1) {
      throw new Error("Refusing backup: production counts do not match the approved baseline");
    }
    const hashes = await primary.sql<{ hash: string }[]>`select hash from drizzle.__drizzle_migrations order by created_at`;
    const prepared = await prepareDatabaseBackup({
      connectionString: primary.directUrl,
      label: "phase16a3-post-migration",
      source: "neon_primary",
      databaseBytes: Number(counts.sql_bytes),
      migrationHashes: hashes.map((row) => row.hash),
      uploadToR2: true,
      ownerUploadApproval: true,
    });
    const download = await verifyBackupObjectChecksum({
      objectKey: prepared.objectKey,
      expectedSha256: prepared.manifest.checksum,
    });
    if (!download.ok || download.actualSha256 !== prepared.manifest.checksum) {
      throw new Error("Downloaded backup checksum does not match the dump");
    }
    const evidence = {
      phase: "16A.3",
      at: prepared.manifest.createdAt,
      host: host,
      database: primary.identity.databaseName,
      objectKey: prepared.objectKey,
      sha256: prepared.manifest.checksum,
      byteSize: prepared.manifest.byteSize,
      uploaded: prepared.uploaded,
      downloadChecksumMatches: true,
      restoreValidated: false,
      restoreDatabaseCreated: false,
      neonDatabaseCreated: false,
      sqlBytes: Number(counts.sql_bytes),
      migrationHashes: hashes.map((row) => row.hash),
      counts: {
        matches: counts.matches,
        clubs: counts.clubs,
        nationalTeams: counts.nations,
        players: counts.players,
        coaches: counts.coaches,
        stadiums: counts.stadiums,
        mediaAssets: counts.media,
        administrators: counts.admins,
        schedules: counts.schedules,
        newsArticles: counts.news,
        foreignKeys: counts.foreign_keys,
      },
    };
    await writeFile(join(process.cwd(), "docs/ops/phase16a3-backup-evidence.json"), JSON.stringify(evidence, null, 2));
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
