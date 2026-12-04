/**
 * Restore the Phase 6.5B.1 dump into one new empty database on the existing restore branch.
 * Does not modify production rows or delete any database.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { projectCapacity } from "../src/lib/infrastructure/capacity";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import { assertRestoreTargetGate, withDatabaseName } from "../src/lib/ingestion/restore-target";
import { assertBackupsBucketPrivate, downloadBackupObject } from "../src/lib/storage/backup-upload";
import { retrieveObject } from "../src/lib/storage/retrieve";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { assertPhase65b1Approvals } from "./phase65b1/approvals";

const OPS = join(process.cwd(), "docs", "ops");
const DATABASE = "football_hub_phase65b1_player_media_restore";
const DUMP = join(process.cwd(), ".tmp", "phase65b1", "phase65b1-player-photographs.dump");
const HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
];
const RESTORE_CEILING = 75 * 1024 * 1024;

function sanitize(text: string) {
  return text.replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]").replace(/npg_[A-Za-z0-9]+/g, "[REDACTED]").slice(-4000);
}

async function inventory(sql: postgres.Sql, endpoint: string) {
  const rows = await sql<{ name: string; bytes: string; template: boolean }[]>`
    select datname::text as name, pg_database_size(datname)::bigint as bytes, datistemplate as template
    from pg_database
  `;
  return rows.map((row) => ({ endpoint, name: row.name, bytes: Number(row.bytes), template: row.template === true }));
}

async function main() {
  assertPhase65b1Approvals();
  assertBackupsBucketPrivate();
  const backup = JSON.parse(await readFile(join(OPS, "phase65b1-backup-evidence.json"), "utf8")) as {
    objectKey: string;
    byteSize: number;
    sha256: string;
  };
  const baseline = JSON.parse(await readFile(join(OPS, "phase65b1-infrastructure-evidence.json"), "utf8")) as {
    digests: { matches: string; players: string; content: string };
  };
  const tools = checkPgTools(18);
  if (!tools.ok) throw new Error("pg_tools_missing");
  process.env.RESTORE_DATABASE_NAME = DATABASE;
  process.env.RESTORE_NEON_BRANCH_NAME = "phase53-restore-verify";
  const gate = assertRestoreTargetGate();
  if (!gate.ok) throw new Error(gate.code ?? "restore_target_rejected");

  const { primary, test } = openPrimaryAndTestTargets();
  const admin = postgres(process.env.RESTORE_DATABASE_DIRECT_URL!.trim(), { max: 1, connect_timeout: 60, onnotice: () => undefined });
  try {
    const rows = [
      ...(await inventory(primary.sql, "primary")).filter((row) => !row.template),
      ...(await inventory(test.sql, "test")).filter((row) => !row.template),
      ...(await inventory(admin, "restore")).filter((row) => !row.template),
    ];
    const seen = new Set<string>();
    const unique = rows.filter((row) => {
      const key = `${row.endpoint}|${row.name}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const total = unique.reduce((sum, row) => sum + row.bytes, 0);
    const projection = projectCapacity({
      inventoryBytes: total,
      authorizedGrowthBytes: 2_097_152 + 3_145_728,
      projectedRestoreBytes: RESTORE_CEILING,
    });
    if (!projection.accepted || projection.stressedReserveBytes <= 0) {
      throw new Error("restore_capacity_closed");
    }
    const existing = unique.find((row) => row.endpoint === "restore" && row.name === DATABASE);
    if (existing) throw new Error("database_already_exists");
    if (!/^[a-z0-9_]+$/.test(DATABASE)) throw new Error("restore database name rejected");
    await admin.unsafe(`CREATE DATABASE ${DATABASE} TEMPLATE template0`);
  } finally {
    await admin.end({ timeout: 5 });
    await primary.end();
    await test.end();
  }

  const downloaded = await downloadBackupObject(backup.objectKey);
  await mkdir(join(process.cwd(), ".tmp", "phase65b1"), { recursive: true });
  await writeFile(DUMP, downloaded.body);
  const sha = createHash("sha256").update(downloaded.body).digest("hex");
  if (sha !== backup.sha256 || downloaded.body.byteLength !== backup.byteSize) throw new Error("backup checksum mismatch");

  const restoreUrl = withDatabaseName(process.env.RESTORE_DATABASE_DIRECT_URL!.trim(), DATABASE);
  const restored = spawnSync("pg_restore", ["--no-owner", "--no-acl", "--exit-on-error", "--dbname", restoreUrl, DUMP], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (restored.status !== 0) {
    await writeFile(join(OPS, "phase65b1-restore-evidence.json"), JSON.stringify({
      phase: "6.5b.1",
      ok: false,
      backupRecoverable: false,
      database: DATABASE,
      databasePreserved: true,
      stderr: sanitize(restored.stderr || ""),
    }, null, 2));
    throw new Error("pg_restore_failed");
  }

  const sql = postgres(restoreUrl, { max: 1, connect_timeout: 60, onnotice: () => undefined });
  try {
    const counts = await sql`
      select
        (select count(*)::int from information_schema.tables
          where table_schema in ('app','core','matches','statistics','history','ingestion','system')
            and table_type = 'BASE TABLE') as application_tables,
        (select count(*)::int from information_schema.table_constraints
          where constraint_type = 'FOREIGN KEY'
            and table_schema in ('app','core','matches','statistics','history','ingestion','system')) as foreign_keys,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.external_entity_ids where provider_code = 'wikidata' and entity_kind = 'player') as wikidata_players,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from core.media_assets) as media_assets,
        (select count(*)::int from core.entity_media) as entity_media,
        (select count(*)::int from core.media_assets where media_category = 'player_photo') as player_photos,
        (select count(*)::int from core.media_assets where media_category = 'national_emblem') as emblems,
        (select count(*)::int from core.media_assets where license is not null and attribution is not null and source_url is not null) as licensed_assets,
        (select pg_database_size(current_database())::bigint) as database_bytes
    `;
    const digests = await sql`
      select
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
        (select encode(sha256(convert_to(coalesce(string_agg(
          m.id::text || ':' || m.status || ':' || coalesce(sc.home_score_ft::text, '') || '-' || coalesce(sc.away_score_ft::text, ''),
          ',' order by m.id), ''), 'UTF8')), 'hex')
          from matches.matches m left join matches.match_scores sc on sc.match_id = m.id) as content
    `;
    const migrations = await sql<{ hash: string }[]>`select hash from drizzle.__drizzle_migrations order by created_at`;
    const hashes = migrations.map((item) => item.hash);
    const row = counts[0] as Record<string, number | string>;
    const digest = digests[0] as Record<string, string>;
    const keys = await sql<{ object_key: string; content_hash: string }[]>`
      select object_key, content_hash from core.media_assets where bucket_kind = 'media' order by object_key
    `;
    let r2Matches = 0;
    for (const item of keys) {
      const object = await retrieveObject("media", item.object_key);
      const hash = createHash("sha256").update(object.body).digest("hex");
      if (hash !== item.content_hash) throw new Error("restored media object hash mismatch");
      r2Matches += 1;
    }
    const hashesOk = hashes.length === HASHES.length && HASHES.every((hash, index) => hashes[index] === hash);
    const countsOk = Number(row.application_tables) === 78
      && Number(row.foreign_keys) === 114
      && Number(row.matches) === 17787
      && Number(row.scored) === 17052
      && Number(row.players) === 951
      && Number(row.external_ids) === 19849
      && Number(row.wikidata_players) === 42
      && Number(row.provenance) === 20092
      && Number(row.media_assets) === 35
      && Number(row.entity_media) === 35
      && Number(row.player_photos) === 24
      && Number(row.emblems) === 11
      && Number(row.licensed_assets) === 35
      && Number(row.database_bytes) <= RESTORE_CEILING
      && hashesOk
      && digest.matches === baseline.digests.matches
      && digest.players === baseline.digests.players
      && digest.content === baseline.digests.content
      && r2Matches === keys.length;
    const evidence = {
      phase: "6.5b.1",
      at: new Date().toISOString(),
      ok: countsOk,
      database: DATABASE,
      endpoint: "ep-tiny-waterfall-bin0r4v4",
      branch: "phase53-restore-verify",
      backupObject: backup.objectKey,
      checksumSha256: sha,
      byteSize: downloaded.body.byteLength,
      containsImageBinaries: false,
      backupRecoverable: countsOk,
      r2ObjectAvailability: countsOk ? `${r2Matches} of ${keys.length} referenced objects matched` : "verification failed",
      restoreSqlBytes: Number(row.database_bytes),
      counts: row,
      migrationHashes: hashes,
      digests: digest,
    };
    await writeFile(join(OPS, "phase65b1-restore-evidence.json"), JSON.stringify(evidence, null, 2));
    if (countsOk) {
      const current = JSON.parse(await readFile(join(OPS, "phase65b1-backup-evidence.json"), "utf8")) as Record<string, unknown>;
      current.backupRecoverable = true;
      current.restoreDatabase = DATABASE;
      current.restoreSqlBytes = Number(row.database_bytes);
      await writeFile(join(OPS, "phase65b1-backup-evidence.json"), JSON.stringify(current, null, 2));
    }
    console.log(JSON.stringify({ ok: countsOk, backupRecoverable: countsOk, restoreSqlBytes: Number(row.database_bytes), r2Matches, tables: Number(row.application_tables) }));
    if (!countsOk) process.exit(1);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  console.error(sanitize(error instanceof Error ? error.message : "restore_failed"));
  process.exit(1);
});
