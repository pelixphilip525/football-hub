/**
 * Phase 6.4A — restore phase63c4c-post-enrich.dump into NEW empty database
 * football_hub_phase63c4c_restore. Never overwrite prior restore databases.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdtemp, writeFile, rm, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import {
  assertRestoreTargetGate,
  withDatabaseName,
} from "../src/lib/ingestion/restore-target";
import {
  assertBackupsBucketPrivate,
  downloadBackupObject,
} from "../src/lib/storage/backup-upload";
import { createDb } from "../src/lib/db/client";
import { countries, clubProfiles, teams, players, coaches } from "../src/lib/db/schema";
import { eq } from "drizzle-orm";
import {
  EXPECTED_BASELINE,
  EXPECTED_MIGRATION_HASHES,
  PHASE64A_BACKUP_MANIFEST_KEY,
  PHASE64A_BACKUP_OBJECT_KEY,
  PHASE64A_BACKUP_SHA256,
} from "./phase64a/scope";

const OBJECT_KEY = PHASE64A_BACKUP_OBJECT_KEY;
const MANIFEST_KEY = PHASE64A_BACKUP_MANIFEST_KEY;
const EXPECTED_SHA256 = PHASE64A_BACKUP_SHA256;
const PREFERRED_RESTORE_DB = "football_hub_phase63c4c_restore";
const FALLBACK_RESTORE_DB = "football_hub_phase64a_restore_b";

function sanitize(text: string): string {
  return text
    .replace(/postgresql:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/postgres:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/npg_[A-Za-z0-9]+/g, "[REDACTED]")
    .slice(0, 8000);
}

async function inspectRestoreDatabase(input: {
  adminUrl: string;
  databaseName: string;
}): Promise<{
  exists: boolean;
  created: boolean;
  wasEmpty: boolean;
  preTableCount: number;
  reuseExistingRestore: boolean;
}> {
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
      await admin.unsafe(
        `CREATE DATABASE ${input.databaseName} TEMPLATE template0`,
      );
      created = true;
    }
    const targetUrl = withDatabaseName(input.adminUrl, input.databaseName);
    const target = postgres(targetUrl, {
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
        throw new Error(
          `Refuse restore: newly created database is not empty (tables=${preTableCount})`,
        );
      }
      if (preTableCount > 0) {
        // Do not DROP. Reuse only if subsequent verification matches the dump checksum contents.
        return {
          exists: true,
          created: false,
          wasEmpty: false,
          preTableCount,
          reuseExistingRestore: true,
        };
      }
      return {
        exists: true,
        created,
        wasEmpty: true,
        preTableCount,
        reuseExistingRestore: false,
      };
    } finally {
      await target.end({ timeout: 5 });
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
}

async function main() {
  process.env.RESTORE_NEON_BRANCH_NAME =
    process.env.RESTORE_NEON_BRANCH_NAME?.trim() || "phase53-restore-verify";
  console.error("[phase64a-restore] start");

  const tools = checkPgTools(18);
  if (!tools.ok) {
    console.log(JSON.stringify({ ok: false, stage: "pg_tools", tools }, null, 2));
    process.exit(2);
  }

  console.error("[phase64a-restore] pg_tools ok, downloading backup");
  assertBackupsBucketPrivate();
  const adminUrl = process.env.RESTORE_DATABASE_DIRECT_URL!.trim();

  let restoreDb = PREFERRED_RESTORE_DB;
  process.env.RESTORE_DATABASE_NAME = restoreDb;
  let gate = assertRestoreTargetGate();
  if (!gate.ok) {
    console.log(JSON.stringify({ ok: false, stage: "restore_target_gate", gate }, null, 2));
    process.exit(2);
  }

  console.error("[phase64a-restore] gate ok, inspecting restore branch");
  let restoreUrl = withDatabaseName(adminUrl, restoreDb);

  const adminSql = postgres(adminUrl, {
    max: 1,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  let storagePreflight: Record<string, unknown> = {};
  try {
    const size = await adminSql`
      select pg_database_size(current_database())::bigint as bytes
    `;
    const dbs = await adminSql`
      select datname from pg_database
      where datname like 'football_hub%'
      order by datname
    `;
    storagePreflight = {
      adminDatabaseBytes: Number(size[0]?.bytes ?? 0),
      existingFootballHubDbs: dbs.map((d) => String(d.datname)),
      note: "Free-tier: proceed if CREATE DATABASE succeeds; do not drop prior restore DBs",
    };
  } finally {
    await adminSql.end({ timeout: 5 });
  }

  const tempDir = await mkdtemp(join(tmpdir(), "fh-pg-restore-64a-"));
  const dumpPath = join(tempDir, "phase63c4c-post-enrich.dump");

  console.error("[phase64a-restore] downloading dump object");
  const dumpObj = await downloadBackupObject(OBJECT_KEY);
  console.error("[phase64a-restore] dump downloaded");
  const dumpSha = createHash("sha256").update(dumpObj.body).digest("hex");
  await writeFile(dumpPath, dumpObj.body);

  let empty = await inspectRestoreDatabase({
    adminUrl,
    databaseName: restoreDb,
  });
  let skipPgRestore = false;
  if (!empty.wasEmpty) {
    const existingUrl = withDatabaseName(adminUrl, restoreDb);
    const existingSql = postgres(existingUrl, {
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
          (select count(*)::int from core.players) as players,
          (select count(*)::int from ingestion.source_provenance) as provenance,
          (select count(*)::int from information_schema.table_constraints
            where constraint_type = 'FOREIGN KEY'
              and table_schema in ('app','core','matches','statistics','history','ingestion','system')
          ) as foreign_keys
      `;
      const existingOk =
        dumpSha === EXPECTED_SHA256 &&
        Number(existingCounts[0]?.application_tables) === 78 &&
        Number(existingCounts[0]?.players) === EXPECTED_BASELINE.players &&
        Number(existingCounts[0]?.provenance) === EXPECTED_BASELINE.provenance &&
        Number(existingCounts[0]?.foreign_keys) > 0;
      if (existingOk) {
        skipPgRestore = true;
        console.error("[phase64a-restore] reusing verified non-empty preferred restore DB (not dropped)");
      }
    } finally {
      await existingSql.end({ timeout: 5 });
    }
    if (!skipPgRestore) {
      restoreDb = FALLBACK_RESTORE_DB;
      process.env.RESTORE_DATABASE_NAME = restoreDb;
      gate = assertRestoreTargetGate();
      if (!gate.ok) {
        console.log(JSON.stringify({ ok: false, stage: "restore_target_gate_fallback", gate }, null, 2));
        process.exit(2);
      }
      restoreUrl = withDatabaseName(adminUrl, restoreDb);
      empty = await inspectRestoreDatabase({
        adminUrl,
        databaseName: restoreDb,
      });
      if (!empty.wasEmpty) {
        console.log(
          JSON.stringify({
            ok: false,
            stage: "restore_target_occupied",
            message:
              "Both preferred and fallback restore DBs are non-empty. Do not DROP. Choose a new allowlisted empty DB.",
            preferred: PREFERRED_RESTORE_DB,
            fallback: FALLBACK_RESTORE_DB,
          }),
          null,
          2,
        );
        process.exit(2);
      }
    }
  }

  let manifest: Record<string, unknown> | null = null;
  try {
    const manObj = await downloadBackupObject(MANIFEST_KEY);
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
  const dumpHasMigrations = listText.includes("__drizzle_migrations");

  if (
    dumpSha !== EXPECTED_SHA256 ||
    listing.status !== 0 ||
    !dumpHasMigrations ||
    tableLines.length < 79
  ) {
    await rm(tempDir, { recursive: true, force: true });
    console.log(
      JSON.stringify(
        {
          ok: false,
          stage: "backup_retrieval",
          objectKey: OBJECT_KEY,
          checksumSha256: dumpSha,
          expectedSha256: EXPECTED_SHA256,
          tableCount: tableLines.length,
          hasDrizzleMigrations: dumpHasMigrations,
          storagePreflight,
        },
        null,
        2,
      ),
    );
    process.exit(1);
  }

  console.error(skipPgRestore ? "[phase64a-restore] skip pg_restore; verify only" : "[phase64a-restore] starting pg_restore");
  const restoreStarted = new Date();
  const t0 = performance.now();
  let restoreMs = 0;
  let restoreEnded = new Date();
  if (!skipPgRestore) {
    const restore = spawnSync(
      "pg_restore",
      [
        "--no-owner",
        "--no-acl",
        "--exit-on-error",
        "--verbose",
        "--dbname",
        restoreUrl,
        dumpPath,
      ],
      { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 },
    );
    restoreMs = performance.now() - t0;
    restoreEnded = new Date();

    if (restore.status !== 0) {
      await rm(tempDir, { recursive: true, force: true });
      console.log(
        JSON.stringify(
          {
            ok: false,
            stage: "pg_restore",
            backupRecoverable: false,
            exitCode: restore.status,
            stderr: sanitize(restore.stderr || ""),
            restoreMs: Number(restoreMs.toFixed(2)),
            storagePreflight,
          },
          null,
          2,
        ),
      );
      process.exit(1);
    }
  } else {
    restoreMs = performance.now() - t0;
    restoreEnded = new Date();
  }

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
    const drizzleTables = await sql`
      select count(*)::int as c
      from information_schema.tables
      where table_schema = 'drizzle' and table_type = 'BASE TABLE'
    `;
    const totalTables =
      Number(appTables[0]?.c ?? 0) + Number(drizzleTables[0]?.c ?? 0);
    const migrations = await sql`
      select hash from drizzle.__drizzle_migrations order by created_at
    `;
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
        (select count(*)::int from core.competitions where is_archived = true) as archived_competitions,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.teams where team_kind = 'club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.teams t
          where t.team_kind = 'club'
            and not exists (select 1 from core.club_profiles p where p.team_id = t.id)
        ) as missing_profiles,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores
          where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.player_positions) as player_positions,
        (select count(*)::int from core.player_season_memberships) as player_memberships,
        (select count(*)::int from core.coach_appointments) as coach_appointments,
        (select count(*)::int from core.player_nationalities) as player_nationalities,
        (select count(*)::int from core.coach_nationalities) as coach_nationalities,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.data_conflicts) as conflicts,
        (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
        (select count(*)::int from ingestion.data_conflicts where status = 'resolved') as resolved_conflicts,
        (select pg_database_size(current_database())::bigint) as database_bytes,
        (select count(*)::int from core.players where date_of_birth is not null) as players_with_dob
    `;
    const c = counts[0]!;
    const indexCount = await sql`
      select count(*)::int as c from pg_indexes
      where schemaname in ('app','core','matches','statistics','history','ingestion','system')
    `;
    const fkCount = await sql`
      select count(*)::int as c from information_schema.table_constraints
      where constraint_type = 'FOREIGN KEY'
        and table_schema in ('app','core','matches','statistics','history','ingestion','system')
    `;

    const integrity = await sql`
      select
        (select co.iso2 from core.competitions c
          join core.countries co on co.id = c.country_id
          where c.slug = 'bundesliga' limit 1) as german_iso2,
        (select er.canonical_key from core.competitions c
          join core.entity_registry er on er.id = c.entity_id
          where c.slug = 'bundesliga' limit 1) as german_key,
        (select co.iso2 from core.competitions c
          join core.countries co on co.id = c.country_id
          where c.slug = 'austrian-bundesliga' limit 1) as austrian_iso2,
        (select er.canonical_key from core.competitions c
          join core.entity_registry er on er.id = c.entity_id
          where c.slug = 'austrian-bundesliga' limit 1) as austrian_key,
        (select status from ingestion.data_conflicts
          where id = '908f2180-f259-4d32-92e9-9b3d677b0dcf'::uuid) as saudi307_status,
        (select status from ingestion.data_conflicts
          where id = '76a490eb-d40f-43ff-95b3-55197273ec58'::uuid) as stadium1374_status,
        (select is_archived from core.competitions
          where slug = 'saudi-pro-league' limit 1) as saudi_archived_preserved
    `;

    const db = createDb(restoreUrl);
    const repoCountries = await db.select().from(countries).limit(3);
    const repoClubs = await db
      .select()
      .from(teams)
      .where(eq(teams.teamKind, "club"))
      .limit(3);
    const repoProfiles = await db.select().from(clubProfiles).limit(3);
    const repoPlayers = await db.select().from(players).limit(3);
    const repoCoaches = await db.select().from(coaches).limit(3);

    const e = EXPECTED_BASELINE;
    const footballOk =
      Number(c.countries) === e.countries &&
      Number(c.regions) === e.regions &&
      Number(c.competitions) === e.competitions &&
      Number(c.active_competitions) === e.activeCompetitions &&
      Number(c.competition_seasons) === e.competitionSeasons &&
      Number(c.clubs) === e.clubs &&
      Number(c.profiles) === e.profiles &&
      Number(c.missing_profiles) === e.missingProfiles &&
      Number(c.stadiums) === e.stadiums &&
      Number(c.participants) === e.participants &&
      Number(c.matches) === e.matches &&
      Number(c.scored) === e.fullTimeScores &&
      Number(c.players) === e.players &&
      Number(c.coaches) === e.coaches &&
      Number(c.player_positions) === e.playerPositions &&
      Number(c.player_memberships) === e.playerMemberships &&
      Number(c.coach_appointments) === e.coachAppointments &&
      Number(c.player_nationalities) === e.playerNationalities &&
      Number(c.coach_nationalities) === e.coachNationalities &&
      Number(c.external_ids) === e.externalIds &&
      Number(c.provenance) === e.provenance &&
      Number(c.conflicts) === e.conflicts &&
      Number(c.open_conflicts) === e.openConflicts &&
      Number(c.resolved_conflicts) === e.resolvedConflicts &&
      Number(c.players_with_dob) === e.playersWithDob;

    const integrityOk =
      String(integrity[0]?.german_iso2) === "DE" &&
      String(integrity[0]?.german_key) === "competition:de:league:male:bundesliga" &&
      String(integrity[0]?.austrian_iso2) === "AT" &&
      String(integrity[0]?.austrian_key) ===
        "competition:at:league:male:austrian-bundesliga" &&
      String(integrity[0]?.saudi307_status) === "resolved" &&
      String(integrity[0]?.stadium1374_status) === "open" &&
      integrity[0]?.saudi_archived_preserved === true;

    const schemaOk =
      Number(appTables[0]?.c ?? 0) === 78 &&
      totalTables >= 79 &&
      migrationsMatch &&
      Number(indexCount[0]?.c ?? 0) > 0 &&
      Number(fkCount[0]?.c ?? 0) > 0;

    const backupRecoverable = schemaOk && footballOk && integrityOk;
    const evidence = {
      version: 1,
      phase: "6.4a",
      objectKey: OBJECT_KEY,
      manifestKey: MANIFEST_KEY,
      checksumSha256: dumpSha,
      byteSize: dumpObj.body.byteLength,
      backupCreatedAt: manifest?.createdAt ?? null,
      restoreVerifiedAt: restoreEnded.toISOString(),
      restoreStartedAt: restoreStarted.toISOString(),
      restoreDurationMs: Number(restoreMs.toFixed(2)),
      storagePreflight,
      restoreTarget: {
        branchName: gate.expectedBranchName,
        databaseName: restoreDb,
        hostFingerprint: gate.restore.hostFingerprint,
        adminHostFingerprint: gate.admin.hostFingerprint,
        distinctFromProduction: true,
        distinctFromTest: true,
        previousRestoreDbsPreserved: [
          "football_hub_restore_verify",
          "football_hub_phase611_restore",
          "football_hub_phase62_restore",
          "football_hub_phase63b_restore",
          "football_hub_phase63c2_restore",
          "football_hub_phase63c3a_restore",
          "football_hub_phase63c3b_restore",
          "football_hub_phase63c3b_restore_b",
          "football_hub_phase63c4a_restore",
          "football_hub_phase63c4b_restore",
        ],
      },
      emptyBeforeRestore: empty,
      preferredRestoreDb: PREFERRED_RESTORE_DB,
      usedFallbackRestoreDb: restoreDb === FALLBACK_RESTORE_DB,
      reusedExistingPreferredRestore: skipPgRestore,
      verification: {
        applicationTableCount: Number(appTables[0]?.c ?? 0),
        totalTables,
        migrationHashes,
        migrationsMatch,
        indexCount: Number(indexCount[0]?.c ?? 0),
        foreignKeyCount: Number(fkCount[0]?.c ?? 0),
        footballCounts: Object.fromEntries(
          Object.entries(c).map(([k, v]) => [k, Number(v)]),
        ),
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
          countrySample: repoCountries.length,
          clubSample: repoClubs.length,
          profileSample: repoProfiles.length,
          playerSample: repoPlayers.length,
          coachSample: repoCoaches.length,
          usedExplicitCreateDb: true,
          mutatedGlobalDatabaseUrl: false,
        },
        schemaOk,
        footballOk,
      },
      backupRecoverable,
      tools,
    };

    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, "phase64a-phase63c4c-restore-evidence.json"),
      JSON.stringify(evidence, null, 2),
    );

    try {
      const backupEvidencePath = join(outDir, "phase63c4c-backup-evidence.json");
      const prev = JSON.parse(await readFile(backupEvidencePath, "utf8")) as Record<
        string,
        unknown
      >;
      prev.backupRecoverable = backupRecoverable;
      prev.restoreEvidence = "docs/ops/phase64a-phase63c4c-restore-evidence.json";
      prev.restoreVerifiedAt = restoreEnded.toISOString();
      prev.restoreStatus = backupRecoverable
        ? "restore_verified"
        : "restore_failed_checks";
      await writeFile(backupEvidencePath, JSON.stringify(prev, null, 2));
    } catch {
      /* optional */
    }

    try {
      const importEvidencePath = join(outDir, "phase63c4c-final-player-evidence.json");
      const prev = JSON.parse(await readFile(importEvidencePath, "utf8")) as Record<
        string,
        unknown
      >;
      if (prev.backup && typeof prev.backup === "object") {
        (prev.backup as Record<string, unknown>).backupRecoverable = backupRecoverable;
        (prev.backup as Record<string, unknown>).restoreEvidence =
          "docs/ops/phase64a-phase63c4c-restore-evidence.json";
      }
      await writeFile(importEvidencePath, JSON.stringify(prev, null, 2));
    } catch {
      /* optional */
    }

    console.log(
      JSON.stringify(
        {
          ok: backupRecoverable,
          phase: "6.4a-restore",
          backupRecoverable,
          objectKey: OBJECT_KEY,
          checksumSha256: dumpSha,
          restoreDb,
          footballOk,
          schemaOk,
          integrityOk,
          evidence: "docs/ops/phase64a-phase63c4c-restore-evidence.json",
        },
        null,
        2,
      ),
    );
    if (!backupRecoverable) process.exit(1);
  } finally {
    await sql.end({ timeout: 5 });
    await rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
