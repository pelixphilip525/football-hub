/**
 * Restore the Phase 6.5A branding dump into one new empty database.
 * Production and TEST are read only after the restore.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import { assertRestoreTargetGate, withDatabaseName } from "../src/lib/ingestion/restore-target";
import { assertBackupsBucketPrivate, downloadBackupObject } from "../src/lib/storage/backup-upload";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { dedupeInventory } from "../src/lib/infrastructure/capacity";
import { assertPhase65a1Approvals } from "./phase65a1/approvals";
import { BRANDING_BACKUP, RESTORE_DATABASE } from "./phase65a1/scope";

const OPS = join(process.cwd(), "docs", "ops");
const DUMP = join(process.cwd(), ".tmp", "phase65a1r", "phase65a-football-branding.dump");
const HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
];

function sanitize(text: string) {
  return text.replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]").replace(/npg_[A-Za-z0-9]+/g, "[REDACTED]").slice(-4000);
}

async function main() {
  assertPhase65a1Approvals();
  assertBackupsBucketPrivate();
  const capacity = JSON.parse(readFileSync(join(OPS, "phase65a1r-capacity-evidence.json"), "utf8")) as { createRestoreDatabase?: boolean };
  const baseline = JSON.parse(readFileSync(join(OPS, "phase65a1r-infrastructure-evidence.json"), "utf8")) as {
    digests: { matches: string; clubs: string; players: string; content: string; media_links: string };
  };
  if (capacity.createRestoreDatabase !== true) {
    console.log(JSON.stringify({ ok: false, stage: "capacity_gate", backupRecoverable: false }));
    process.exit(2);
  }
  const tools = checkPgTools(18);
  if (!tools.ok) {
    console.log(JSON.stringify({ ok: false, stage: "pg_tools" }));
    process.exit(2);
  }
  process.env.RESTORE_DATABASE_NAME = RESTORE_DATABASE;
  process.env.RESTORE_NEON_BRANCH_NAME = "phase53-restore-verify";
  const gate = assertRestoreTargetGate();
  if (!gate.ok) {
    console.log(JSON.stringify({ ok: false, stage: "restore_target_gate", code: gate.code }));
    process.exit(2);
  }
  const downloaded = await downloadBackupObject(BRANDING_BACKUP.objectKey);
  await mkdir(join(process.cwd(), ".tmp", "phase65a1r"), { recursive: true });
  await writeFile(DUMP, downloaded.body);
  const sha = createHash("sha256").update(downloaded.body).digest("hex");
  if (sha !== BRANDING_BACKUP.sha256 || downloaded.body.byteLength !== BRANDING_BACKUP.bytes) {
    console.log(JSON.stringify({ ok: false, stage: "checksum", bytes: downloaded.body.byteLength }));
    process.exit(2);
  }
  const adminUrl = process.env.RESTORE_DATABASE_DIRECT_URL!.trim();
  const admin = postgres(adminUrl, { max: 1, idle_timeout: 20, connect_timeout: 60, onnotice: () => undefined });
  let created = false;
  try {
    const existing = await admin`select 1 as ok from pg_database where datname = ${RESTORE_DATABASE}`;
    if (existing[0]) {
      console.log(JSON.stringify({ ok: false, stage: "database_already_exists", database: RESTORE_DATABASE, backupRecoverable: false }));
      process.exit(2);
    }
    if (!/^[a-z0-9_]+$/.test(RESTORE_DATABASE)) throw new Error("restore database name rejected");
    await admin.unsafe(`CREATE DATABASE ${RESTORE_DATABASE} TEMPLATE template0`);
    created = true;
  } finally {
    await admin.end({ timeout: 5 });
  }
  const restoreUrl = withDatabaseName(adminUrl, RESTORE_DATABASE);
  const restored = spawnSync("pg_restore", ["--no-owner", "--no-acl", "--exit-on-error", "--dbname", restoreUrl, DUMP], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (restored.status !== 0) {
    await writeFile(join(OPS, "phase65a1r-restore-evidence.json"), JSON.stringify({
      phase: "6.5a.1-r",
      at: new Date().toISOString(),
      ok: false,
      backupRecoverable: false,
      database: RESTORE_DATABASE,
      created,
      databasePreserved: true,
      exitCode: restored.status,
      stderr: sanitize(restored.stderr || ""),
    }, null, 2));
    console.log(JSON.stringify({ ok: false, stage: "pg_restore", backupRecoverable: false, databasePreserved: true }));
    process.exit(1);
  }
  const sql = postgres(restoreUrl, { max: 1, idle_timeout: 20, connect_timeout: 60, onnotice: () => undefined });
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
        (select count(*)::int from core.teams where team_kind = 'club') as clubs,
        (select count(*)::int from core.teams where team_kind = 'national') as national_teams,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from core.media_assets) as media_assets,
        (select count(*)::int from core.entity_media) as entity_media,
        (select count(*)::int from core.media_assets where license is not null and attribution is not null and source_url is not null) as licensed_assets,
        (select pg_database_size(current_database())::bigint) as database_bytes
    `;
    const digests = await sql`
      select
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as clubs,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
        (select encode(sha256(convert_to(coalesce(string_agg(
          m.id::text || ':' || m.status || ':' || coalesce(sc.home_score_ft::text, '') || '-' || coalesce(sc.away_score_ft::text, ''),
          ',' order by m.id), ''), 'UTF8')), 'hex')
          from matches.matches m left join matches.match_scores sc on sc.match_id = m.id) as content,
        (select encode(sha256(convert_to(coalesce(string_agg(entity_id::text || ':' || media_asset_id::text || ':' || role, ',' order by entity_id, media_asset_id, role), ''), 'UTF8')), 'hex') from core.entity_media) as media_links
    `;
    const migrations = await sql`select hash from drizzle.__drizzle_migrations order by created_at`;
    const hashes = migrations.map((item) => String(item.hash));
    const row = counts[0] as Record<string, number | string>;
    const digest = digests[0] as Record<string, string>;
    const hashesOk = hashes.length === HASHES.length && HASHES.every((hash, index) => hashes[index] === hash);
    const countsOk = Number(row.application_tables) === 78
      && Number(row.foreign_keys) === 114
      && Number(row.matches) === 17787
      && Number(row.scored) === 17052
      && Number(row.clubs) === 404
      && Number(row.national_teams) === 66
      && Number(row.players) === 951
      && Number(row.coaches) === 68
      && Number(row.stadiums) === 224
      && Number(row.competitions) === 18
      && Number(row.active_competitions) === 17
      && Number(row.competition_seasons) === 78
      && Number(row.participants) === 1480
      && Number(row.external_ids) === 19807
      && Number(row.provenance) === 20026
      && Number(row.media_assets) === 11
      && Number(row.entity_media) === 11
      && Number(row.licensed_assets) === 11
      && Number(row.database_bytes) <= 75 * 1024 * 1024
      && hashesOk
      && digest.matches === baseline.digests.matches
      && digest.clubs === baseline.digests.clubs
      && digest.players === baseline.digests.players
      && digest.content === baseline.digests.content
      && digest.media_links === baseline.digests.media_links;
    const { primary, test } = openPrimaryAndTestTargets();
    try {
      const after = await primary.sql`
        select
          (select pg_database_size(current_database())::bigint) as bytes,
          (select count(*)::int from matches.matches) as matches,
          (select count(*)::int from core.media_assets) as media,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches_digest,
          (select encode(sha256(convert_to(coalesce(string_agg(
            m.id::text || ':' || m.status || ':' || coalesce(sc.home_score_ft::text, '') || '-' || coalesce(sc.away_score_ft::text, ''),
            ',' order by m.id), ''), 'UTF8')), 'hex')
            from matches.matches m left join matches.match_scores sc on sc.match_id = m.id) as content
      `;
      const primaryUnchanged = String(after[0]?.matches_digest) === baseline.digests.matches
        && String(after[0]?.content) === baseline.digests.content
        && Number(after[0]?.matches) === 17787
        && Number(after[0]?.media) === 11
        && Number(after[0]?.bytes) === 58_769_408;
      const restoreAdmin = postgres(adminUrl, { max: 1, connect_timeout: 60, onnotice: () => undefined });
      const restoreDbs = await restoreAdmin`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`;
      await restoreAdmin.end({ timeout: 5 });
      const primaryDbs = await primary.sql`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`;
      const testDbs = await test.sql`select pg_database_size(current_database())::bigint as bytes`;
      const testDbsAll = await test.sql`select datname::text as name, pg_database_size(datname)::bigint as bytes from pg_database`;
      const inventory = dedupeInventory([
        ...primaryDbs.map((item) => ({ endpoint: "primary", name: item.name, bytes: Number(item.bytes) })),
        ...testDbsAll.map((item) => ({ endpoint: "test", name: item.name, bytes: Number(item.bytes) })),
        ...restoreDbs.map((item) => ({ endpoint: "restore", name: item.name, bytes: Number(item.bytes) })),
      ]);
      const recoverable = countsOk && primaryUnchanged;
      const evidence = {
        phase: "6.5a.1-r",
        at: new Date().toISOString(),
        ok: recoverable,
        database: RESTORE_DATABASE,
        endpoint: "ep-tiny-waterfall-bin0r4v4",
        branch: "phase53-restore-verify",
        created,
        backupObject: BRANDING_BACKUP.objectKey,
        checksumSha256: sha,
        byteSize: downloaded.body.byteLength,
        containsImageBinaries: false,
        backupRecoverable: recoverable,
        restoreSqlBytes: Number(row.database_bytes),
        counts: row,
        migrationHashes: hashes,
        digests: digest,
        r2Objects: {
          reused: "docs/ops/phase65a1-r2-object-manifest.json",
          existingVerified: true,
          objectCount: 11,
          note: "The same-session object verification was reused. No media object was uploaded or deleted.",
        },
        primaryAfter: {
          matches: Number(after[0]?.matches),
          media: Number(after[0]?.media),
          sqlBytes: Number(after[0]?.bytes),
          digestsMatch: primaryUnchanged,
        },
        testSqlBytes: Number(testDbs[0]?.bytes),
        inventoryBytesAfter: inventory.totalBytes,
      };
      await writeFile(join(OPS, "phase65a1r-restore-evidence.json"), JSON.stringify(evidence, null, 2));
      await writeFile(join(OPS, "phase65a1r-integrity-evidence.json"), JSON.stringify({
        phase: "6.5a.1-r",
        countsOk,
        hashesOk,
        digestMatch: digest.matches === baseline.digests.matches && digest.content === baseline.digests.content && digest.media_links === baseline.digests.media_links,
        licensedAssets: Number(row.licensed_assets),
        primaryUnchanged,
        backupRecoverable: recoverable,
        r2ObjectAvailability: "11 of 11 hashes matched in the same-session verification",
        postgresContainsImageBinaries: false,
      }, null, 2));
      if (!recoverable) {
        console.log(JSON.stringify({ ok: false, stage: "verification", backupRecoverable: false, databasePreserved: true, tables: Number(row.application_tables), foreignKeys: Number(row.foreign_keys) }));
        process.exit(1);
      }
      console.log(JSON.stringify({
        ok: true,
        backupRecoverable: true,
        database: RESTORE_DATABASE,
        restoreSqlBytes: Number(row.database_bytes),
        inventoryBytes: inventory.totalBytes,
        primaryUnchanged,
      }));
    } finally {
      await primary.end();
      await test.end();
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "restore_failed";
  console.log(JSON.stringify({ ok: false, message: sanitize(message) }));
  process.exit(1);
});
