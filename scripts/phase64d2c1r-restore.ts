/**
 * Restore phase64d2b-international-history.dump into one new empty database
 * on the existing restore branch. Never touches primary or TEST.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import { assertRestoreTargetGate, withDatabaseName } from "../src/lib/ingestion/restore-target";
import { downloadBackupObject } from "../src/lib/storage/backup-upload";
import { assertPhase64d2c1rApproval } from "./phase64d2c1r/approvals";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import {
  BACKUP,
  EXPECTED,
  MIGRATION_HASHES,
  RESTORE_DATABASE,
} from "./phase64d2c1/scope";

const OPS = join(process.cwd(), "docs", "ops");
const DUMP = join(process.cwd(), ".tmp", "phase64d2c1r", "phase64d2b-international-history.dump");

function sanitize(text: string) {
  return text.replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]").replace(/npg_[A-Za-z0-9]+/g, "[REDACTED]").slice(-4000);
}

async function main() {
  assertPhase64d2c1rApproval("restore");
  assertPhase64d2c1rApproval("cleanup");
  const capacityPath = join(OPS, "phase64d2c1r-capacity-evidence.json");
  if (!existsSync(capacityPath)) {
    console.log(JSON.stringify({ ok: false, stage: "capacity_missing" }));
    process.exit(2);
  }
  const capacity = JSON.parse(readFileSync(capacityPath, "utf8")) as { createRestoreDatabase?: boolean };
  if (capacity.createRestoreDatabase !== true) {
    console.log(JSON.stringify({ ok: false, stage: "capacity_gate", createRestoreDatabase: false }));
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
  let dump: Buffer;
  try {
    dump = await readFile(DUMP);
  } catch {
    const downloaded = await downloadBackupObject(BACKUP.objectKey);
    dump = downloaded.body;
    await mkdir(join(process.cwd(), ".tmp", "phase64d2c1r"), { recursive: true });
    await writeFile(DUMP, dump);
  }
  const sha = createHash("sha256").update(dump).digest("hex");
  if (sha !== BACKUP.sha256 || dump.byteLength !== BACKUP.bytes) {
    console.log(JSON.stringify({ ok: false, stage: "local_dump_checksum" }));
    process.exit(2);
  }
  const adminUrl = process.env.RESTORE_DATABASE_DIRECT_URL!.trim();
  const admin = postgres(adminUrl, { max: 1, idle_timeout: 20, connect_timeout: 60, onnotice: () => undefined });
  let created = false;
  try {
    const existing = await admin`select 1 as ok from pg_database where datname = ${RESTORE_DATABASE}`;
    if (!existing[0]) {
      if (!/^[a-z0-9_]+$/.test(RESTORE_DATABASE)) throw new Error("restore database name rejected");
      await admin.unsafe(`CREATE DATABASE ${RESTORE_DATABASE} TEMPLATE template0`);
      created = true;
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
  const restoreUrl = withDatabaseName(adminUrl, RESTORE_DATABASE);
  const probe = postgres(restoreUrl, { max: 1, idle_timeout: 20, connect_timeout: 60, onnotice: () => undefined });
  let skipRestore = false;
  try {
    const tables = await probe`
      select count(*)::int as c from information_schema.tables
      where table_schema in ('app','core','matches','statistics','history','ingestion','system')
        and table_type = 'BASE TABLE'
    `;
    const count = Number(tables[0]?.c ?? 0);
    if (count > 0 && created) throw new Error("new restore database was not empty");
    if (count > 0) {
      const matches = await probe`select count(*)::int as c from matches.matches`;
      skipRestore = Number(matches[0]?.c) === EXPECTED.matches;
      if (!skipRestore) {
        console.log(JSON.stringify({
          ok: false,
          stage: "restore_target_occupied",
          backupRecoverable: false,
          database: RESTORE_DATABASE,
          message: "The database exists and does not match this dump. It was not dropped and no second database was created.",
        }));
        process.exit(2);
      }
    }
  } finally {
    await probe.end({ timeout: 5 });
  }
  if (!skipRestore) {
    const restore = spawnSync("pg_restore", ["--no-owner", "--no-acl", "--exit-on-error", "--dbname", restoreUrl, DUMP], {
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    });
    if (restore.status !== 0) {
      console.log(JSON.stringify({
        ok: false,
        stage: "pg_restore",
        backupRecoverable: false,
        databasePreserved: RESTORE_DATABASE,
        exitCode: restore.status,
        stderr: sanitize(restore.stderr || ""),
      }));
      process.exit(1);
    }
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
        (select count(*)::int from core.club_profiles) as club_profiles,
        (select count(*)::int from core.teams where team_kind = 'national') as national_teams,
        (select count(*)::int from core.national_team_profiles) as national_profiles,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from ingestion.external_entity_ids) as mappings,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from matches.match_scores where home_score_et is not null) as extra_time,
        (select count(*)::int from matches.match_scores where home_score_pen is not null) as shootouts,
        (select pg_database_size(current_database())::bigint) as database_bytes
    `;
    const migrations = await sql`select hash from drizzle.__drizzle_migrations order by created_at`;
    const hashes = migrations.map((row) => String(row.hash));
    const international = await sql`
      select count(*)::int as matches
      from matches.matches m
      join core.competition_seasons cs on cs.id = m.competition_season_id
      join core.competitions c on c.id = cs.competition_id
      where c.slug in ('fifa-world-cup', 'uefa-european-championship')
    `;
    const champions = await sql`
      select count(*)::int as matches
      from matches.matches m
      join core.competition_seasons cs on cs.id = m.competition_season_id
      join core.competitions c on c.id = cs.competition_id
      where c.slug = 'uefa-champions-league'
    `;
    const checkpoints = await sql`
      select workload, status from ingestion.sync_checkpoints
      where workload like 'phase64d2b_%'
      order by workload
    `;
    const anchors = await sql`
      select
        (select count(*)::int from core.teams where id = 'b18eae3a-acf1-45db-8854-41ebe3e91f66'::uuid and team_kind = 'club') as al_hilal,
        (select count(*)::int from core.teams where id = '39818f41-24b0-48b3-ae14-68830f93ef6a'::uuid and team_kind = 'club') as al_ahli,
        (select count(*)::int from core.national_team_profiles where fifa_code = 'BRA') as brazil,
        (select status from ingestion.data_conflicts where id = '908f2180-f259-4d32-92e9-9b3d677b0dcf'::uuid) as saudi_status,
        (select status from ingestion.data_conflicts where id = '76a490eb-d40f-43ff-95b3-55197273ec58'::uuid) as stadium_status
    `;
    const row = counts[0]!;
    const expectedCheckpoints = [
      "phase64d2b_euro_2016",
      "phase64d2b_euro_2020",
      "phase64d2b_euro_2024",
      "phase64d2b_worldcup_2014",
      "phase64d2b_worldcup_2018",
      "phase64d2b_worldcup_2022",
    ];
    const checkpointOk = expectedCheckpoints.every((name) => checkpoints.some((item) => item.workload === name && item.status === "completed"));
    const hashesOk = hashes.length === MIGRATION_HASHES.length && MIGRATION_HASHES.every((hash, index) => hashes[index] === hash);
    const countsOk =
      Number(row.application_tables) === EXPECTED.applicationTables &&
      Number(row.foreign_keys) === EXPECTED.foreignKeys &&
      Number(row.matches) === EXPECTED.matches &&
      Number(row.scored) === EXPECTED.fullTimeScores &&
      Number(row.clubs) === EXPECTED.clubs &&
      Number(row.club_profiles) === EXPECTED.clubProfiles &&
      Number(row.national_teams) === EXPECTED.nationalTeams &&
      Number(row.national_profiles) === EXPECTED.nationalProfiles &&
      Number(row.competition_seasons) === EXPECTED.competitionSeasons &&
      Number(row.participants) === EXPECTED.participants &&
      Number(row.players) === EXPECTED.players &&
      Number(row.coaches) === EXPECTED.coaches &&
      Number(row.mappings) === EXPECTED.externalIds &&
      Number(row.provenance) === EXPECTED.provenance &&
      Number(row.extra_time) === EXPECTED.extraTime &&
      Number(row.shootouts) === EXPECTED.shootouts &&
      Number(international[0]?.matches) === EXPECTED.internationalFixtures &&
      Number(champions[0]?.matches) === EXPECTED.championsLeagueMatches &&
      checkpointOk &&
      hashesOk &&
      Number(anchors[0]?.al_hilal) === 1 &&
      Number(anchors[0]?.al_ahli) === 1 &&
      Number(anchors[0]?.brazil) === 1 &&
      String(anchors[0]?.saudi_status) === "resolved" &&
      String(anchors[0]?.stadium_status) === "open";
    const { primary } = openPrimaryAndTestTargets();
    let primaryUnchanged = false;
    try {
      const maintenance = JSON.parse(await readFile(join(OPS, "phase64d2c1r-cleanup-preflight.json"), "utf8")) as {
        baseline: { uuidDigests: Record<string, string>; primarySqlBytes: number };
      };
      const after = await primary.sql`
        select
          (select pg_database_size(current_database())::bigint) as bytes,
          (select count(*)::int from matches.matches) as matches,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches_digest
      `;
      primaryUnchanged = String(after[0]?.matches_digest) === maintenance.baseline.uuidDigests.matches
        && Number(after[0]?.matches) === EXPECTED.matches;
      const evidence = {
        phase: "6.4d.2c.1-r",
        previousVerifiedRestorePreserved: "football_hub_phase64d1f_finalized_restore",
        at: new Date().toISOString(),
        database: RESTORE_DATABASE,
        endpoint: "ep-tiny-waterfall-bin0r4v4",
        branch: "phase53-restore-verify",
        created,
        reusedExistingMatchingDatabase: skipRestore,
        backupObject: BACKUP.objectKey,
        checksumSha256: sha,
        byteSize: dump.byteLength,
        backupRecoverable: countsOk,
        restoreSqlBytes: Number(row.database_bytes),
        counts: row,
        migrationHashes: hashes,
        checkpoints,
        anchors: anchors[0],
        primaryAfter: {
          matches: Number(after[0]?.matches),
          sqlBytes: Number(after[0]?.bytes),
          digestMatchesPreflight: primaryUnchanged,
          preflightSqlBytes: maintenance.baseline.primarySqlBytes,
        },
      };
      await writeFile(join(OPS, "phase64d2c1r-restore-evidence.json"), JSON.stringify(evidence, null, 2));
      if (!countsOk) {
        console.log(JSON.stringify({ ok: false, stage: "verification", backupRecoverable: false, database: RESTORE_DATABASE }));
        process.exit(1);
      }
      const retentionPath = join(OPS, "restore-database-retention-plan.json");
      const retention = JSON.parse(await readFile(retentionPath, "utf8")) as {
        latestVerifiedBackup: string;
        latestVerifiedRestoreDatabase: string;
        databases: Array<Record<string, unknown>>;
        backupPresence: Array<Record<string, unknown>>;
      };
      retention.latestVerifiedBackup = BACKUP.objectKey;
      retention.latestVerifiedRestoreDatabase = RESTORE_DATABASE;
      retention.databases = retention.databases.map((item) => item.name === "football_hub_phase64d1f_finalized_restore"
        ? { ...item, requiredForCurrentOperations: false, cleanupCandidate: false }
        : item);
      retention.databases.unshift({
        name: RESTORE_DATABASE,
        sqlBytes: Number(row.database_bytes),
        backupObject: BACKUP.objectKey,
        checksumSha256: BACKUP.sha256,
        existsInR2: true,
        complete: true,
        verificationStatus: "restore_verified_in_6.4d.2c.1-r",
        requiredForCurrentOperations: true,
        cleanupCandidate: false,
      });
      retention.backupPresence = retention.backupPresence.map((item) => item.key === BACKUP.objectKey
        ? { ...item, database: RESTORE_DATABASE, status: "restore_verified_in_6.4d.2c.1-r" }
        : item);
      await writeFile(retentionPath, JSON.stringify(retention, null, 2));
      console.log(JSON.stringify({
        ok: true,
        backupRecoverable: true,
        database: RESTORE_DATABASE,
        restoreSqlBytes: Number(row.database_bytes),
        primaryUnchanged,
      }));
    } finally {
      await primary.end();
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(sanitize(error instanceof Error ? error.message : String(error)));
  process.exit(1);
});
