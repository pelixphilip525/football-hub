/**
 * Restore-verify postgres/2026-12-03/phase64d1f-uefa-finalized.dump
 * into football_hub_phase64d1f_finalized_restore on the restore branch.
 * Never DROP existing databases. Never restore into primary or TEST.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import { assertRestoreTargetGate, withDatabaseName } from "../src/lib/ingestion/restore-target";
import { assertBackupsBucketPrivate, downloadBackupObject } from "../src/lib/storage/backup-upload";
import { createDb } from "../src/lib/db/client";
import { countries, clubProfiles, teams, players, coaches } from "../src/lib/db/schema";
import { eq } from "drizzle-orm";
import { assertAllPhase64d2aApprovals } from "./phase64d2a/approvals";
import {
  BACKUP_BYTES,
  BACKUP_OBJECT_KEY,
  BACKUP_SHA256,
  EXPECTED_BASELINE,
  EXPECTED_MIGRATION_HASHES,
  FINALIZED_CLUB_MAPPINGS,
  RESTORE_DATABASE,
} from "./phase64d2a/scope";

function sanitize(text: string): string {
  return text
    .replace(/postgresql:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/postgres:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/npg_[A-Za-z0-9]+/g, "[REDACTED]")
    .slice(-4000);
}

async function inspectRestoreDatabase(input: { adminUrl: string; databaseName: string }) {
  const admin = postgres(input.adminUrl, {
    max: 1,
    idle_timeout: 20,
    connect_timeout: 60,
    onnotice: () => undefined,
  });
  try {
    const existing = await admin`
      select 1 as ok from pg_database where datname = ${input.databaseName} limit 1
    `;
    let created = false;
    if (!existing[0]) {
      await admin.unsafe(`CREATE DATABASE ${input.databaseName} TEMPLATE template0`);
      created = true;
    }
    const target = postgres(withDatabaseName(input.adminUrl, input.databaseName), {
      max: 1,
      idle_timeout: 20,
      connect_timeout: 60,
      onnotice: () => undefined,
    });
    try {
      const rows = await target`
        select count(*)::int as c
        from information_schema.tables
        where table_schema in (
          'app','core','matches','statistics','history','ingestion','system','drizzle'
        )
          and table_type = 'BASE TABLE'
      `;
      const preTableCount = Number(rows[0]?.c ?? 0);
      if (preTableCount > 0 && created) {
        throw new Error(`Refuse restore: newly created database is not empty (tables=${preTableCount})`);
      }
      return {
        exists: true,
        created,
        wasEmpty: preTableCount === 0,
        preTableCount,
      };
    } finally {
      await target.end({ timeout: 5 });
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
}

async function main() {
  const approvals = assertAllPhase64d2aApprovals();
  const capacityPath = join(process.cwd(), "docs", "ops", "phase64d2a-capacity-evidence.json");
  if (!existsSync(capacityPath)) {
    console.log(JSON.stringify({ ok: false, stage: "capacity_missing" }, null, 2));
    process.exit(2);
  }
  const capacity = JSON.parse(readFileSync(capacityPath, "utf8")) as { gateF?: { ok?: boolean; createRestoreDatabase?: boolean } };
  if (capacity.gateF?.ok !== true || capacity.gateF.createRestoreDatabase !== true) {
    console.log(JSON.stringify({ ok: false, stage: "capacity_gate", createRestoreDatabase: false }, null, 2));
    process.exit(2);
  }
  process.env.RESTORE_NEON_BRANCH_NAME =
    process.env.RESTORE_NEON_BRANCH_NAME?.trim() || "phase53-restore-verify";
  const tools = checkPgTools(18);
  if (!tools.ok) {
    console.log(JSON.stringify({ ok: false, stage: "pg_tools", tools }, null, 2));
    process.exit(2);
  }
  assertBackupsBucketPrivate();
  const adminUrl = process.env.RESTORE_DATABASE_DIRECT_URL!.trim();

  const restoreDb = RESTORE_DATABASE;
  process.env.RESTORE_DATABASE_NAME = restoreDb;
  const gate = assertRestoreTargetGate();
  if (!gate.ok) {
    console.log(JSON.stringify({ ok: false, stage: "restore_target_gate", gate }, null, 2));
    process.exit(2);
  }

  const adminSql = postgres(adminUrl, {
    max: 1,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  let storagePreflight: Record<string, unknown> = {};
  try {
    const size = await adminSql`select pg_database_size(current_database())::bigint as bytes`;
    const dbs = await adminSql`
      select datname, pg_database_size(datname)::bigint as bytes
      from pg_database
      where datname like 'football_hub%' or datname = current_database()
      order by datname
    `;
    storagePreflight = {
      adminDatabaseBytes: Number(size[0]?.bytes ?? 0),
      existingFootballHubDbs: dbs.map((d) => ({
        name: String(d.datname),
        sqlBytes: Number(d.bytes),
      })),
      sqlBytesSum: dbs.reduce((s, d) => s + Number(d.bytes), 0),
      note: "SQL sizes are not Neon billable storage. Do not DROP prior restore DBs.",
    };
  } finally {
    await adminSql.end({ timeout: 5 });
  }

  const tempDir = await mkdtemp(join(tmpdir(), "fh-pg-restore-64d2a-"));
  const dumpPath = join(tempDir, "phase64d1f-uefa-finalized.dump");
  const dumpObj = await downloadBackupObject(BACKUP_OBJECT_KEY);
  const dumpSha = createHash("sha256").update(dumpObj.body).digest("hex");
  await writeFile(dumpPath, dumpObj.body);

  const empty = await inspectRestoreDatabase({ adminUrl, databaseName: restoreDb });
  let skipPgRestore = false;
  if (!empty.wasEmpty) {
    const existingSql = postgres(withDatabaseName(adminUrl, restoreDb), {
      max: 1,
      idle_timeout: 20,
      connect_timeout: 30,
      onnotice: () => undefined,
    });
    try {
      const existingCounts = await existingSql`
        select
          (select count(*)::int from information_schema.tables
            where table_schema in ('app','core','matches','statistics','history','ingestion','system')
              and table_type = 'BASE TABLE') as application_tables,
          (select count(*)::int from matches.matches) as matches,
          (select count(*)::int from information_schema.table_constraints
            where constraint_type = 'FOREIGN KEY'
              and table_schema in ('app','core','matches','statistics','history','ingestion','system')
          ) as foreign_keys
      `;
      const existingOk =
        dumpSha === BACKUP_SHA256 &&
        Number(existingCounts[0]?.application_tables) === 78 &&
        Number(existingCounts[0]?.matches) === EXPECTED_BASELINE.matches &&
        Number(existingCounts[0]?.foreign_keys) === EXPECTED_BASELINE.foreignKeys;
      if (existingOk) skipPgRestore = true;
    } finally {
      await existingSql.end({ timeout: 5 });
    }
    if (!skipPgRestore) {
      console.log(JSON.stringify({
        ok: false,
        stage: "restore_target_occupied",
        message: "Preferred restore database is occupied and does not match this dump. Do not DROP it or create another database.",
        database: RESTORE_DATABASE,
      }, null, 2));
      process.exit(2);
    }
  }

  const BACKUP_MANIFEST_KEY = "postgres/2026-12-03/phase64d1f-uefa-finalized.manifest.json";
  let manifest: Record<string, unknown> | null = null;
  try {
    const manObj = await downloadBackupObject(BACKUP_MANIFEST_KEY);
    manifest = JSON.parse(manObj.body.toString("utf8")) as Record<string, unknown>;
  } catch {
    manifest = null;
  }

  const listing = spawnSync("pg_restore", ["--list", dumpPath], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  const listText = listing.stdout || "";
  const tableLines = listText
    .split("\n")
    .filter((line) => /\bTABLE\b/.test(line) && !/\bTABLE DATA\b/.test(line));
  if (
    dumpSha !== BACKUP_SHA256 ||
    dumpObj.body.byteLength !== BACKUP_BYTES ||
    listing.status !== 0 ||
    !listText.includes("__drizzle_migrations") ||
    tableLines.length < 79
  ) {
    await rm(tempDir, { recursive: true, force: true });
    console.log(
      JSON.stringify({
        ok: false,
        stage: "backup_retrieval",
        checksumSha256: dumpSha,
        expectedSha256: BACKUP_SHA256,
        tableCount: tableLines.length,
      }, null, 2),
    );
    process.exit(1);
  }

  const restoreUrl = withDatabaseName(adminUrl, restoreDb);
  const restoreStarted = new Date();
  const t0 = performance.now();
  if (!skipPgRestore) {
    const restore = spawnSync(
      "pg_restore",
      ["--no-owner", "--no-acl", "--exit-on-error", "--verbose", "--dbname", restoreUrl, dumpPath],
      { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 },
    );
    if (restore.status !== 0) {
      await rm(tempDir, { recursive: true, force: true });
      console.log(
        JSON.stringify({
          ok: false,
          stage: "pg_restore",
          backupRecoverable: false,
          exitCode: restore.status,
          stderr: sanitize(restore.stderr || ""),
        }, null, 2),
      );
      process.exit(1);
    }
  }
  const restoreMs = performance.now() - t0;
  const restoreEnded = new Date();

  const sql = postgres(restoreUrl, {
    max: 2,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  try {
    const appTables = await sql`
      select count(*)::int as c
      from information_schema.tables
      where table_schema in ('app','core','matches','statistics','history','ingestion','system')
        and table_type = 'BASE TABLE'
    `;
    const migrations = await sql`select hash from drizzle.__drizzle_migrations order by created_at`;
    const migrationHashes = migrations.map((m) => String(m.hash));
    const migrationsMatch =
      migrationHashes.length === EXPECTED_MIGRATION_HASHES.length &&
      EXPECTED_MIGRATION_HASHES.every((h, i) => migrationHashes[i] === h);
    const counts = await sql`
      select
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.regions) as regions,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
        (select count(*)::int from core.seasons) as core_seasons,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.teams where team_kind = 'club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores
          where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
        (select count(*)::int from ingestion.data_conflicts where status = 'resolved') as resolved_conflicts,
        (select count(*)::int from core.players where date_of_birth is not null) as players_with_dob,
        (select pg_database_size(current_database())::bigint) as database_bytes
    `;
    const fkCount = await sql`
      select count(*)::int as c from information_schema.table_constraints
      where constraint_type = 'FOREIGN KEY'
        and table_schema in ('app','core','matches','statistics','history','ingestion','system')
    `;
    const integrity = await sql`
      select
        (select co.iso2 from core.competitions c join core.countries co on co.id = c.country_id
          where c.slug = 'bundesliga' limit 1) as german_iso2,
        (select co.iso2 from core.competitions c join core.countries co on co.id = c.country_id
          where c.slug = 'austrian-bundesliga' limit 1) as austrian_iso2,
        (select status from ingestion.data_conflicts
          where id = '908f2180-f259-4d32-92e9-9b3d677b0dcf'::uuid) as saudi307_status,
        (select status from ingestion.data_conflicts
          where id = '76a490eb-d40f-43ff-95b3-55197273ec58'::uuid) as stadium1374_status,
        (select count(*)::int from matches.matches
          where id = '956ccaec-ed7f-4efb-8c0b-4d83300fd537'::uuid) as sample_pl_match
    `;
    const db = createDb(restoreUrl);
    const repoCountries = await db.select().from(countries).limit(3);
    const repoClubs = await db.select().from(teams).where(eq(teams.teamKind, "club")).limit(3);
    const repoProfiles = await db.select().from(clubProfiles).limit(3);
    const repoPlayers = await db.select().from(players).limit(3);
    const repoCoaches = await db.select().from(coaches).limit(3);
    const ucl = await sql`
      select
        (select country_id is null from core.competitions where slug = 'uefa-champions-league') as country_null,
        (select count(*)::int from matches.matches m
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug = 'uefa-champions-league') as matches,
        (select count(*)::int from matches.match_scores s
          join matches.matches m on m.id = s.match_id
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug = 'uefa-champions-league' and s.home_score_et is not null) as extra_time,
        (select count(*)::int from matches.match_scores s
          join matches.matches m on m.id = s.match_id
          join core.competition_seasons cs on cs.id = m.competition_season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug = 'uefa-champions-league' and s.home_score_pen is not null) as penalties
    `;
    const c = counts[0]!;
    const e = EXPECTED_BASELINE;
    const footballOk =
      Number(c.countries) === e.countries &&
      Number(c.matches) === e.matches &&
      Number(c.scored) === e.fullTimeScores &&
      Number(c.clubs) === e.clubs &&
      Number(c.profiles) === e.profiles &&
      Number(c.participants) === e.participants &&
      Number(c.competition_seasons) === e.competitionSeasons &&
      Number(c.players) === e.players &&
      Number(c.coaches) === e.coaches &&
      Number(c.external_ids) === e.externalIds &&
      Number(c.provenance) === e.provenance &&
      Number(c.open_conflicts) === e.openConflicts &&
      Number(c.resolved_conflicts) === e.resolvedConflicts &&
      ucl[0]?.country_null === true &&
      Number(ucl[0]?.matches) === e.championsLeagueMatches &&
      Number(ucl[0]?.extra_time) === e.extraTime &&
      Number(ucl[0]?.penalties) === e.penalties;
    const mapped = await sql`
      select e.external_id
      from ingestion.external_entity_ids e
      join core.teams t on t.entity_id = e.canonical_entity_id
      where e.provider_code = 'football_data' and e.entity_kind = 'club'
        and e.external_id = any(${FINALIZED_CLUB_MAPPINGS.map((row) => row.fdId)}::text[])
    `;
    const checkpoint = await sql`
      select status, coverage_json
      from ingestion.sync_checkpoints
      where workload = 'phase64d1f_ucl_deferred_finalization'
    `;
    const remaining = ((checkpoint[0]?.coverage_json as { remainingDeferredIds?: unknown[] } | null)?.remainingDeferredIds) ?? [];
    const identityOk = mapped.length === FINALIZED_CLUB_MAPPINGS.length
      && String(checkpoint[0]?.status) === "completed"
      && remaining.length === 0;
    const integrityOk =
      String(integrity[0]?.german_iso2) === "DE" &&
      String(integrity[0]?.austrian_iso2) === "AT" &&
      String(integrity[0]?.saudi307_status) === "resolved" &&
      String(integrity[0]?.stadium1374_status) === "open" &&
      Number(integrity[0]?.sample_pl_match) === 1;
    const schemaOk =
      Number(appTables[0]?.c ?? 0) === 78 &&
      migrationsMatch &&
      Number(fkCount[0]?.c ?? 0) === e.foreignKeys;
    const backupRecoverable = schemaOk && footballOk && integrityOk && identityOk;
    const evidence = {
      version: 1,
      phase: "6.4d.2a",
      objectKey: BACKUP_OBJECT_KEY,
      manifestKey: BACKUP_MANIFEST_KEY,
      checksumSha256: dumpSha,
      byteSize: dumpObj.body.byteLength,
      backupCreatedAt: manifest?.createdAt ?? null,
      restoreVerifiedAt: restoreEnded.toISOString(),
      restoreStartedAt: restoreStarted.toISOString(),
      restoreDurationMs: Number(restoreMs.toFixed(2)),
      approvals,
      storagePreflight,
      restoreTarget: {
        branchName: gate.expectedBranchName,
        databaseName: restoreDb,
        hostFingerprint: gate.restore.hostFingerprint,
        distinctFromProduction: true,
        distinctFromTest: true,
      },
      emptyBeforeRestore: empty,
      reusedExistingPreferredRestore: skipPgRestore,
      verification: {
        applicationTableCount: Number(appTables[0]?.c ?? 0),
        migrationHashes,
        migrationsMatch,
        foreignKeyCount: Number(fkCount[0]?.c ?? 0),
        footballCounts: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, Number(v)])),
        expectedCounts: e,
        integrityChecks: integrity[0],
        integrityOk,
        repositoryConnectivity: {
          ok:
            repoCountries.length > 0 &&
            repoClubs.length > 0 &&
            repoProfiles.length > 0 &&
            repoPlayers.length > 0 &&
            repoCoaches.length > 0,
        },
        schemaOk,
        footballOk,
        identityOk,
        finalizedClubMappings: mapped.length,
        finalizationCheckpoint: String(checkpoint[0]?.status ?? "missing"),
      },
      backupRecoverable,
      tools,
    };
    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, "phase64d2a-restore-evidence.json"), JSON.stringify(evidence, null, 2));
    console.log(
      JSON.stringify({
        ok: backupRecoverable,
        backupRecoverable,
        restoreDb,
        footballOk,
        schemaOk,
        integrityOk,
        foreignKeys: Number(fkCount[0]?.c ?? 0),
        matches: Number(c.matches),
      }, null, 2),
    );
    if (!backupRecoverable) process.exit(1);
  } finally {
    await sql.end({ timeout: 5 });
    await rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
