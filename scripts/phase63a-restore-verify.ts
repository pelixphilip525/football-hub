/**
 * Phase 6.3A — restore phase62-post-repair-final.dump into NEW empty database
 * football_hub_phase62_restore on phase53-restore-verify.
 * Preserves football_hub_restore_verify and football_hub_phase611_restore.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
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
import { countries, clubProfiles, teams } from "../src/lib/db/schema";
import { eq } from "drizzle-orm";

const OBJECT_KEY = "postgres/2026-12-02/phase62-post-repair-final.dump";
const MANIFEST_KEY = "postgres/2026-12-02/phase62-post-repair-final.manifest.json";
const EXPECTED_SHA256 =
  "6fe61cdabc282973388e56d316a5e4ee380330d5c0af35fb6bfb04677128f85e";
const RESTORE_DB = "football_hub_phase62_restore";

const EXPECTED_MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
];

const EXPECTED_COUNTS = {
  countries: 12,
  regions: 2,
  competitions: 14,
  competitionSeasons: 15,
  clubs: 237,
  profiles: 237,
  missingProfiles: 0,
  stadiums: 224,
  participants: 253,
  matches: 380,
  scored: 380,
  externalIds: 1124,
  provenance: 1147,
  conflicts: 2,
};

const ALL_SCHEMAS = [
  "app",
  "core",
  "matches",
  "statistics",
  "history",
  "ingestion",
  "system",
  "drizzle",
] as const;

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
}): Promise<{ created: boolean; wasEmpty: boolean; preTableCount: number }> {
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

  const empty = await ensureEmptyRestoreDatabase({
    adminUrl,
    databaseName: RESTORE_DB,
  });

  const tempDir = await mkdtemp(join(tmpdir(), "fh-pg-restore-62-"));
  const dumpPath = join(tempDir, "phase62-post-repair-final.dump");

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
        (select count(*)::int from core.club_profiles where venue_stadium_id is not null) as stadium_relationships,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores
          where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.data_conflicts) as conflicts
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

    const footballOk =
      Number(c.countries) === EXPECTED_COUNTS.countries &&
      Number(c.regions) === EXPECTED_COUNTS.regions &&
      Number(c.competitions) === EXPECTED_COUNTS.competitions &&
      Number(c.active_competitions) === 13 &&
      Number(c.archived_competitions) === 1 &&
      Number(c.competition_seasons) === EXPECTED_COUNTS.competitionSeasons &&
      Number(c.clubs) === EXPECTED_COUNTS.clubs &&
      Number(c.profiles) === EXPECTED_COUNTS.profiles &&
      Number(c.missing_profiles) === EXPECTED_COUNTS.missingProfiles &&
      Number(c.stadiums) === EXPECTED_COUNTS.stadiums &&
      Number(c.participants) === EXPECTED_COUNTS.participants &&
      Number(c.matches) === EXPECTED_COUNTS.matches &&
      Number(c.scored) === EXPECTED_COUNTS.scored &&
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
      phase: "6.3a",
      objectKey: OBJECT_KEY,
      manifestKey: MANIFEST_KEY,
      checksumSha256: dumpSha,
      byteSize: dumpObj.body.byteLength,
      backupCreatedAt: manifest?.createdAt ?? null,
      restoreVerifiedAt: restoreEnded.toISOString(),
      restoreStartedAt: restoreStarted.toISOString(),
      restoreDurationMs: Number(restoreMs.toFixed(2)),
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
        footballCounts: {
          countries: Number(c.countries),
          regions: Number(c.regions),
          competitions: Number(c.competitions),
          activeCompetitions: Number(c.active_competitions),
          archivedCompetitions: Number(c.archived_competitions),
          competitionSeasons: Number(c.competition_seasons),
          clubs: Number(c.clubs),
          profiles: Number(c.profiles),
          missingProfiles: Number(c.missing_profiles),
          stadiums: Number(c.stadiums),
          stadiumRelationships: Number(c.stadium_relationships),
          participants: Number(c.participants),
          matches: Number(c.matches),
          scored: Number(c.scored),
          externalIds: Number(c.external_ids),
          provenance: Number(c.provenance),
          conflicts: Number(c.conflicts),
        },
        expectedCounts: EXPECTED_COUNTS,
        repositoryConnectivity: {
          ok: repoCountries.length > 0 && repoClubs.length > 0 && repoProfiles.length > 0,
          countrySample: repoCountries.length,
          clubSample: repoClubs.length,
          profileSample: repoProfiles.length,
          usedExplicitCreateDb: true,
          mutatedGlobalDatabaseUrl: false,
        },
        schemaOk,
        footballOk,
      },
      backupRecoverable,
      schemasExpected: ALL_SCHEMAS,
      tools,
    };

    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, "phase63a-phase62-restore-evidence.json"),
      JSON.stringify(evidence, null, 2),
    );
    // Mirror recoverability onto backup evidence without deleting prior backups
    const backupEvidencePath = join(outDir, "phase62-backup-evidence.json");
    try {
      const prev = JSON.parse(
        await (await import("node:fs/promises")).readFile(backupEvidencePath, "utf8"),
      ) as Record<string, unknown>;
      prev.backupRecoverable = backupRecoverable;
      prev.restoreEvidence = "docs/ops/phase63a-phase62-restore-evidence.json";
      prev.restoreVerifiedAt = restoreEnded.toISOString();
      await writeFile(backupEvidencePath, JSON.stringify(prev, null, 2));
    } catch {
      /* keep restore evidence as source of truth */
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
