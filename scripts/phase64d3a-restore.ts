/**
 * Restore the Copa América dump into one new empty database on the existing restore branch.
 * Never touches production or TEST football rows.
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
import { assertBackupsBucketPrivate, downloadBackupObject } from "../src/lib/storage/backup-upload";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { assertPhase64d3aApproval } from "./phase64d3a/approvals";
import { BACKUP, BASELINE, MIGRATION_HASHES, RESTORE_DATABASE } from "./phase64d3a/scope";

const OPS = join(process.cwd(), "docs", "ops");
const DUMP = join(process.cwd(), ".tmp", "phase64d3a", "phase64d2c2-copa-america-history.dump");

function sanitize(text: string) {
  return text.replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]").replace(/npg_[A-Za-z0-9]+/g, "[REDACTED]").slice(-4000);
}

async function main() {
  assertPhase64d3aApproval("restore");
  assertBackupsBucketPrivate();
  const capacityPath = join(OPS, "phase64d3a-capacity-evidence.json");
  if (!existsSync(capacityPath)) {
    console.log(JSON.stringify({ ok: false, stage: "capacity_missing" }));
    process.exit(2);
  }
  const capacity = JSON.parse(readFileSync(capacityPath, "utf8")) as {
    createRestoreDatabase?: boolean;
    baseline: { uuidDigests: Record<string, string>; externalIds: number; provenance: number; primarySqlBytes: number };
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
  const downloaded = await downloadBackupObject(BACKUP.objectKey);
  const dump = downloaded.body;
  await mkdir(join(process.cwd(), ".tmp", "phase64d3a"), { recursive: true });
  await writeFile(DUMP, dump);
  const sha = createHash("sha256").update(dump).digest("hex");
  if (sha !== BACKUP.sha256 || dump.byteLength !== BACKUP.bytes) {
    console.log(JSON.stringify({ ok: false, stage: "checksum", bytes: dump.byteLength, shaMatches: sha === BACKUP.sha256 }));
    process.exit(2);
  }
  const adminUrl = process.env.RESTORE_DATABASE_DIRECT_URL!.trim();
  const admin = postgres(adminUrl, { max: 1, idle_timeout: 20, connect_timeout: 60, onnotice: () => undefined });
  let created = false;
  try {
    const existing = await admin`select 1 as ok from pg_database where datname = ${RESTORE_DATABASE}`;
    if (existing[0]) {
      console.log(JSON.stringify({
        ok: false,
        stage: "database_already_exists",
        database: RESTORE_DATABASE,
        backupRecoverable: false,
        message: "The named restore database already exists. It was not replaced and no second database was created.",
      }));
      process.exit(2);
    }
    if (!/^[a-z0-9_]+$/.test(RESTORE_DATABASE)) throw new Error("restore database name rejected");
    await admin.unsafe(`CREATE DATABASE ${RESTORE_DATABASE} TEMPLATE template0`);
    created = true;
  } finally {
    await admin.end({ timeout: 5 });
  }
  const restoreUrl = withDatabaseName(adminUrl, RESTORE_DATABASE);
  const restore = spawnSync("pg_restore", ["--no-owner", "--no-acl", "--exit-on-error", "--dbname", restoreUrl, DUMP], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (restore.status !== 0) {
    await writeFile(join(OPS, "phase64d3a-restore-evidence.json"), JSON.stringify({
      phase: "6.4d.3a",
      at: new Date().toISOString(),
      ok: false,
      backupRecoverable: false,
      database: RESTORE_DATABASE,
      databasePreserved: true,
      created,
      exitCode: restore.status,
      stderr: sanitize(restore.stderr || ""),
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
        (select count(*)::int from matches.matches) - (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as without_regulation,
        (select count(*)::int from matches.match_scores where home_score_et is not null) as extra_time,
        (select count(*)::int from matches.match_scores where home_score_pen is not null) as shootouts,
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
        (select count(*)::int from (
          select provider_code, entity_kind, external_id from ingestion.external_entity_ids
          group by 1, 2, 3 having count(*) > 1
        ) duplicates) as duplicate_mappings,
        (select count(*)::int from matches.matches m
          where not exists (select 1 from core.teams t where t.id = m.home_team_id)
             or not exists (select 1 from core.teams t where t.id = m.away_team_id)) as orphan_match_teams,
        (select pg_database_size(current_database())::bigint) as database_bytes
    `;
    const copa = await sql`
      select
        (select count(*)::int from ingestion.external_entity_ids where external_id like 'openfootball:copa-america:2021:%') as fixtures_2021,
        (select count(*)::int from ingestion.external_entity_ids where external_id like 'openfootball:copa-america:2024:%') as fixtures_2024,
        (select count(*)::int from ingestion.external_entity_ids e
          join ingestion.source_provenance p on p.canonical_entity_id = e.canonical_entity_id and p.record_kind = 'match'
          join matches.match_scores s on s.match_id = p.record_id::uuid
          where e.external_id like 'openfootball:copa-america:%' and s.home_score_pen is not null and s.home_score_et is null) as direct_shootouts,
        (select count(*)::int from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug = 'uefa-champions-league') as champions_league,
        (select count(*)::int from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug in ('fifa-world-cup', 'uefa-european-championship')) as international
    `;
    const finalRow = await sql`
      select s.home_score_ft, s.away_score_ft, s.home_score_et, s.away_score_et, s.home_score_pen, s.away_score_pen, m.round_name
      from ingestion.external_entity_ids e
      join ingestion.source_provenance p on p.canonical_entity_id = e.canonical_entity_id and p.record_kind = 'match'
      join matches.matches m on m.id = p.record_id::uuid
      join matches.match_scores s on s.match_id = m.id
      join core.teams h on h.id = m.home_team_id
      join core.teams a on a.id = m.away_team_id
      where e.external_id like 'openfootball:copa-america:2024:%'
        and h.name = 'Argentina' and a.name = 'Colombia'
      limit 1
    `;
    const migrations = await sql`select hash from drizzle.__drizzle_migrations order by created_at`;
    const hashes = migrations.map((row) => String(row.hash));
    const checkpoints = await sql`
      select workload, status from ingestion.sync_checkpoints
      where workload in ('phase64d2c2_copa_america_2021', 'phase64d2c2_copa_america_2024')
    `;
    const digests = await sql`
      select
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as clubs,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'national') as national_teams,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.coaches) as coaches
    `;
    const row = counts[0]!;
    const final = finalRow[0];
    const digest = digests[0] as Record<string, string>;
    const hashesOk = hashes.length === MIGRATION_HASHES.length && MIGRATION_HASHES.every((hash, index) => hashes[index] === hash);
    const checkpointOk = ["phase64d2c2_copa_america_2021", "phase64d2c2_copa_america_2024"]
      .every((name) => checkpoints.some((item) => item.workload === name && item.status === "completed"));
    const finalOk = Number(final?.home_score_ft) === 0 && Number(final?.away_score_ft) === 0
      && Number(final?.home_score_et) === 1 && Number(final?.away_score_et) === 0
      && final?.home_score_pen == null;
    const countsOk = Number(row.application_tables) === BASELINE.applicationTables
      && Number(row.foreign_keys) === BASELINE.foreignKeys
      && Number(row.matches) === BASELINE.matches
      && Number(row.scored) === BASELINE.fullTimeScores
      && Number(row.without_regulation) === BASELINE.fixturesWithoutRegulation
      && Number(row.extra_time) === BASELINE.extraTime
      && Number(row.shootouts) === BASELINE.shootouts
      && Number(row.clubs) === BASELINE.clubs
      && Number(row.club_profiles) === BASELINE.clubProfiles
      && Number(row.national_teams) === BASELINE.nationalTeams
      && Number(row.national_profiles) === BASELINE.nationalProfiles
      && Number(row.competition_seasons) === BASELINE.competitionSeasons
      && Number(row.participants) === BASELINE.participants
      && Number(row.players) === BASELINE.players
      && Number(row.coaches) === BASELINE.coaches
      && Number(row.mappings) === capacity.baseline.externalIds
      && Number(row.provenance) === capacity.baseline.provenance
      && Number(row.duplicate_mappings) === 0
      && Number(row.orphan_match_teams) === 0
      && Number(copa[0]?.fixtures_2021) === 28
      && Number(copa[0]?.fixtures_2024) === 32
      && Number(copa[0]?.direct_shootouts) === 7
      && Number(copa[0]?.champions_league) === 503
      && Number(copa[0]?.international) === 345
      && Number(row.database_bytes) <= 75 * 1024 * 1024
      && hashesOk && checkpointOk && finalOk
      && digest.matches === capacity.baseline.uuidDigests.matches
      && digest.clubs === capacity.baseline.uuidDigests.clubs
      && digest.national_teams === capacity.baseline.uuidDigests.national_teams
      && digest.players === capacity.baseline.uuidDigests.players
      && digest.coaches === capacity.baseline.uuidDigests.coaches;
    const { primary } = openPrimaryAndTestTargets();
    try {
      const after = await primary.sql`
        select
          (select pg_database_size(current_database())::bigint) as bytes,
          (select count(*)::int from matches.matches) as matches,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches_digest
      `;
      const primaryUnchanged = String(after[0]?.matches_digest) === capacity.baseline.uuidDigests.matches
        && Number(after[0]?.matches) === BASELINE.matches;
      const evidence = {
        phase: "6.4d.3a",
        at: new Date().toISOString(),
        ok: countsOk && primaryUnchanged,
        database: RESTORE_DATABASE,
        endpoint: "ep-tiny-waterfall-bin0r4v4",
        branch: "phase53-restore-verify",
        created,
        backupObject: BACKUP.objectKey,
        checksumSha256: sha,
        byteSize: dump.byteLength,
        privateBucket: true,
        backupRecoverable: countsOk && primaryUnchanged,
        restoreSqlBytes: Number(row.database_bytes),
        counts: row,
        copa: copa[0],
        final2024: final ?? null,
        migrationHashes: hashes,
        checkpoints,
        primaryAfter: {
          matches: Number(after[0]?.matches),
          sqlBytes: Number(after[0]?.bytes),
          digestMatchesPreflight: primaryUnchanged,
          preflightSqlBytes: capacity.baseline.primarySqlBytes,
        },
      };
      await writeFile(join(OPS, "phase64d3a-restore-evidence.json"), JSON.stringify(evidence, null, 2));
      if (!countsOk || !primaryUnchanged) {
        console.log(JSON.stringify({ ok: false, stage: "verification", backupRecoverable: false, databasePreserved: true }));
        process.exit(1);
      }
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

main().catch((error: unknown) => {
  console.error(sanitize(error instanceof Error ? error.message : String(error)));
  process.exit(1);
});
