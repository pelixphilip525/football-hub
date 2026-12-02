/**
 * Phase 6.3C.1 — restore phase63b-post-import.dump into NEW empty database
 * football_hub_phase63b_restore on phase53-restore-verify.
 * Preserves prior restore DBs. No production writes.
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

const OBJECT_KEY = "postgres/2026-12-02/phase63b-post-import.dump";
const MANIFEST_KEY = "postgres/2026-12-02/phase63b-post-import.manifest.json";
const EXPECTED_SHA256 =
  "f79849946e3291530b1e689c6abc449e77e7bc67ff1c234aa8e923936c6116d1";
const RESTORE_DB = "football_hub_phase63b_restore";

const EXPECTED_MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
];

const EXPECTED_COUNTS = {
  countries: 14,
  regions: 2,
  competitions: 14,
  activeCompetitions: 13,
  competitionSeasons: 15,
  clubs: 237,
  profiles: 237,
  missingProfiles: 0,
  stadiums: 224,
  participants: 253,
  matches: 380,
  scored: 380,
  players: 228,
  coaches: 13,
  playerPositions: 228,
  playerMemberships: 228,
  coachAppointments: 13,
  playerNationalities: 0,
  coachNationalities: 11,
  externalIds: 1372,
  provenance: 1388,
  conflicts: 2,
  databaseBytes: 16_261_120,
};

function sanitize(text: string): string {
  return text
    .replace(/postgresql:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/postgres:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/npg_[A-Za-z0-9]+/g, "[REDACTED]")
    .slice(0, 8000);
}

async function ensureEmptyRestoreDatabase(input: {
  adminUrl: string;
  databaseName: string;
}): Promise<{
  created: boolean;
  wasEmpty: boolean;
  preTableCount: number;
  storageBytesBefore?: number;
}> {
  const admin = postgres(input.adminUrl, {
    max: 1,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  try {
    const existing = await admin`
      select 1 as ok from pg_database where datname = ${input.databaseName} limit 1
    `;
    let created = false;
    if (!existing[0]) {
      await admin.unsafe(`CREATE DATABASE ${input.databaseName}`);
      created = true;
    }
    const targetUrl = withDatabaseName(input.adminUrl, input.databaseName);
    const target = postgres(targetUrl, {
      max: 1,
      idle_timeout: 20,
      connect_timeout: 30,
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
      if (preTableCount > 0) {
        throw new Error(
          `Refuse restore: target database is not empty (tables=${preTableCount})`,
        );
      }
      return { created, wasEmpty: true, preTableCount };
    } finally {
      await target.end({ timeout: 5 });
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
}

async function main() {
  process.env.RESTORE_DATABASE_NAME = RESTORE_DB;
  process.env.RESTORE_NEON_BRANCH_NAME =
    process.env.RESTORE_NEON_BRANCH_NAME?.trim() || "phase53-restore-verify";

  const tools = checkPgTools(18);
  if (!tools.ok) {
    console.log(JSON.stringify({ ok: false, stage: "pg_tools", tools }, null, 2));
    process.exit(2);
  }

  const gate = assertRestoreTargetGate();
  if (!gate.ok) {
    console.log(JSON.stringify({ ok: false, stage: "restore_target_gate", gate }, null, 2));
    process.exit(2);
  }
  if (gate.expectedDatabaseName !== RESTORE_DB) {
    console.log(
      JSON.stringify({
        ok: false,
        message: `Expected database ${RESTORE_DB}, got ${gate.expectedDatabaseName}`,
      }),
    );
    process.exit(2);
  }

  assertBackupsBucketPrivate();
  const adminUrl = process.env.RESTORE_DATABASE_DIRECT_URL!.trim();
  const restoreUrl = withDatabaseName(adminUrl, RESTORE_DB);

  // Storage / compute preflight on admin (branch)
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

  const empty = await ensureEmptyRestoreDatabase({
    adminUrl,
    databaseName: RESTORE_DB,
  });

  const tempDir = await mkdtemp(join(tmpdir(), "fh-pg-restore-63b-"));
  const dumpPath = join(tempDir, "phase63b-post-import.dump");

  const dumpObj = await downloadBackupObject(OBJECT_KEY);
  const dumpSha = createHash("sha256").update(dumpObj.body).digest("hex");
  await writeFile(dumpPath, dumpObj.body);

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

  const restoreStarted = new Date();
  const t0 = performance.now();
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
  const restoreMs = performance.now() - t0;
  const restoreEnded = new Date();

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
        (select pg_database_size(current_database())::bigint) as database_bytes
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

    const footballOk =
      Number(c.countries) === EXPECTED_COUNTS.countries &&
      Number(c.regions) === EXPECTED_COUNTS.regions &&
      Number(c.competitions) === EXPECTED_COUNTS.competitions &&
      Number(c.active_competitions) === EXPECTED_COUNTS.activeCompetitions &&
      Number(c.competition_seasons) === EXPECTED_COUNTS.competitionSeasons &&
      Number(c.clubs) === EXPECTED_COUNTS.clubs &&
      Number(c.profiles) === EXPECTED_COUNTS.profiles &&
      Number(c.missing_profiles) === EXPECTED_COUNTS.missingProfiles &&
      Number(c.stadiums) === EXPECTED_COUNTS.stadiums &&
      Number(c.participants) === EXPECTED_COUNTS.participants &&
      Number(c.matches) === EXPECTED_COUNTS.matches &&
      Number(c.scored) === EXPECTED_COUNTS.scored &&
      Number(c.players) === EXPECTED_COUNTS.players &&
      Number(c.coaches) === EXPECTED_COUNTS.coaches &&
      Number(c.player_positions) === EXPECTED_COUNTS.playerPositions &&
      Number(c.player_memberships) === EXPECTED_COUNTS.playerMemberships &&
      Number(c.coach_appointments) === EXPECTED_COUNTS.coachAppointments &&
      Number(c.player_nationalities) === EXPECTED_COUNTS.playerNationalities &&
      Number(c.coach_nationalities) === EXPECTED_COUNTS.coachNationalities &&
      Number(c.external_ids) === EXPECTED_COUNTS.externalIds &&
      Number(c.provenance) === EXPECTED_COUNTS.provenance &&
      Number(c.conflicts) === EXPECTED_COUNTS.conflicts;

    const schemaOk =
      Number(appTables[0]?.c ?? 0) === 78 &&
      totalTables >= 79 &&
      migrationsMatch &&
      Number(indexCount[0]?.c ?? 0) > 0 &&
      Number(fkCount[0]?.c ?? 0) > 0;

    const backupRecoverable = schemaOk && footballOk;
    const evidence = {
      version: 1,
      phase: "6.3c.1",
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
        databaseName: RESTORE_DB,
        hostFingerprint: gate.restore.hostFingerprint,
        adminHostFingerprint: gate.admin.hostFingerprint,
        distinctFromProduction: true,
        distinctFromTest: true,
        previousRestoreDbsPreserved: [
          "football_hub_restore_verify",
          "football_hub_phase611_restore",
          "football_hub_phase62_restore",
        ],
      },
      emptyBeforeRestore: empty,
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
        expectedCounts: EXPECTED_COUNTS,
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
      join(outDir, "phase63c1-phase63b-restore-evidence.json"),
      JSON.stringify(evidence, null, 2),
    );

    // Mirror recoverability onto 6.3B backup evidence
    try {
      const backupEvidencePath = join(outDir, "phase63b-backup-evidence.json");
      const prev = JSON.parse(await readFile(backupEvidencePath, "utf8")) as Record<
        string,
        unknown
      >;
      prev.backupRecoverable = backupRecoverable;
      prev.restoreEvidence = "docs/ops/phase63c1-phase63b-restore-evidence.json";
      prev.restoreVerifiedAt = restoreEnded.toISOString();
      await writeFile(backupEvidencePath, JSON.stringify(prev, null, 2));
    } catch {
      /* optional */
    }

    try {
      const importEvidencePath = join(outDir, "phase63b-import-evidence.json");
      const prev = JSON.parse(await readFile(importEvidencePath, "utf8")) as Record<
        string,
        unknown
      >;
      if (prev.backup && typeof prev.backup === "object") {
        (prev.backup as Record<string, unknown>).backupRecoverable = backupRecoverable;
        (prev.backup as Record<string, unknown>).restoreEvidence =
          "docs/ops/phase63c1-phase63b-restore-evidence.json";
      }
      await writeFile(importEvidencePath, JSON.stringify(prev, null, 2));
    } catch {
      /* optional */
    }

    console.log(JSON.stringify({ ok: backupRecoverable, ...evidence }, null, 2));
    if (!backupRecoverable) process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
    await rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
