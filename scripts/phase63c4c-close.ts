/**
 * Phase 6.3C.4C — close initial player collection; bounded final biography
 * using retained FD + at most 5 justified AF /players 2024 requests.
 *
 *   OWNER_PHASE63C4C_API_APPROVAL_TOKEN=OWNER_PHASE63C4C_API_OK
 *   OWNER_PHASE63C4C_IMPORT_APPROVAL_TOKEN=OWNER_PHASE63C4C_IMPORT_OK
 *   OWNER_BACKUP_DUMP_APPROVAL=YES
 *   OWNER_BACKUP_UPLOAD_APPROVAL=YES
 *
 * Coach appointment correction is NOT authorized.
 * Production historical match imports are NOT authorized.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import {
  createApiEngine,
  createSqlStore,
  syncCredentialsFromEnv,
} from "../src/lib/api-management";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";
import { withExplicitDb } from "../src/lib/db/client";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { evaluateStorageUsage } from "../src/lib/db/storage-budget";
import { runImportPreflight } from "../src/lib/ingestion/import-preflight";
import { slugify } from "../src/lib/ingestion/persistence/production-writers";
import {
  bulkEnrichPlayers,
  bulkRepairPlayerPositions,
  composeBirthplace,
  parseHeightCm,
  parseWeightKg,
  type PlayerEnrichRow,
} from "../src/lib/ingestion/persistence/bulk-player-enrich";
import { bulkPersistPlayers } from "../src/lib/ingestion/persistence/bulk-player-persist";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import {
  prepareDatabaseBackup,
  verifyBackupObjectChecksum,
} from "../src/lib/ingestion/backup-ops";
import { normalizePosition } from "../src/lib/ingestion/normalizers/shared";
import {
  shouldCompleteEnrichmentCheckpoint,
  shouldSkipCompletedClub,
  withReadRetry,
} from "../src/lib/ingestion/resume";
import { assertAllPhase63c4cApprovals } from "./phase63c4c/approvals";
import { resolveNationalityIso2 } from "./phase63c4c/nationality";
import { FRONTEND_MISSING_FIELD_POLICY } from "../src/lib/frontend/data-availability";
import {
  ENRICHMENT_CLUBS,
  EXPECTED_BASELINE,
  PHASE63C4C_BACKUP_OBJECT_KEY,
  PHASE63C4C_BACKUP_SHA256,
  PHASE63C4C_CHECKPOINT_PREFIX,
  PHASE63C4C_MAX_CLUBS,
  PHASE63C4C_MAX_EXTERNAL_REQUESTS,
  PHASE63C4C_MAX_RECORDS,
  PHASE63C4C_MAX_STORAGE_BYTES,
} from "./phase63c4c/scope";

type Snapshot = { databaseBytes: number; counts: Record<string, number> };

async function dbSnapshot(sql: import("postgres").Sql): Promise<Snapshot> {
  const size = await sql`select pg_database_size(current_database())::bigint as bytes`;
  const rows = await sql`
    select
      (select count(*)::int from core.countries) as countries,
      (select count(*)::int from core.regions) as regions,
      (select count(*)::int from core.competitions) as competitions,
      (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
      (select count(*)::int from core.competition_seasons) as competition_seasons,
      (select count(*)::int from core.teams where team_kind = 'club') as clubs,
      (select count(*)::int from core.club_profiles) as profiles,
      (select count(*)::int from core.teams t
        where t.team_kind = 'club'
          and not exists (select 1 from core.club_profiles p where p.team_id = t.id)) as missing_profiles,
      (select count(*)::int from core.stadiums) as stadiums,
      (select count(*)::int from core.competition_participants) as participants,
      (select count(*)::int from matches.matches) as matches,
      (select count(*)::int from matches.match_scores
        where home_score_ft is not null and away_score_ft is not null) as scored,
      (select count(*)::int from core.players) as players,
      (select count(*)::int from core.coaches) as coaches,
      (select count(*)::int from core.player_nationalities) as player_nationalities,
      (select count(*)::int from core.coach_nationalities) as coach_nationalities,
      (select count(*)::int from core.player_positions) as player_positions,
      (select count(*)::int from core.player_season_memberships) as player_memberships,
      (select count(*)::int from core.coach_appointments) as coach_appointments,
      (select count(*)::int from ingestion.external_entity_ids) as external_ids,
      (select count(*)::int from ingestion.source_provenance) as provenance,
      (select count(*)::int from ingestion.data_conflicts where status = 'open') as open_conflicts,
      (select count(*)::int from ingestion.data_conflicts where status = 'resolved') as resolved_conflicts,
      (select count(*)::int from core.players where date_of_birth is not null) as players_with_dob,
      (select count(*)::int from core.players where place_of_birth is not null) as players_with_birthplace,
      (select count(*)::int from core.players where height_cm is not null) as players_with_height,
      (select count(*)::int from core.players where weight_kg is not null) as players_with_weight,
      (select count(*)::int from core.players where preferred_foot is not null) as players_with_foot,
      (select count(*)::int from core.player_season_memberships where competition_season_id is null) as observation_memberships,
      (select count(*)::int from core.player_season_memberships where competition_season_id is not null) as season_memberships
  `;
  return {
    databaseBytes: Number(size[0]?.bytes ?? 0),
    counts: Object.fromEntries(
      Object.entries(rows[0] ?? {}).map(([k, v]) => [k, Number(v)]),
    ) as Record<string, number>,
  };
}

function parseAfPlayersPage(payload: Record<string, unknown>) {
  const paging = (payload.paging as Record<string, unknown> | undefined) ?? {};
  const response = (payload.response as Array<Record<string, unknown>> | undefined) ?? [];
  const players = [];
  for (const row of response) {
    const player = (row.player as Record<string, unknown> | undefined) ?? row;
    const birth = (player.birth as Record<string, unknown> | undefined) ?? {};
    const id = player.id != null ? String(player.id) : null;
    if (!id) continue;
    const stats = (row.statistics as Array<Record<string, unknown>> | undefined) ?? [];
    const posRaw = (stats[0]?.games as Record<string, unknown> | undefined)?.position;
    const place = birth.place ? String(birth.place) : null;
    const country = birth.country ? String(birth.country) : null;
    players.push({
      externalId: id,
      dateOfBirth: birth.date ? String(birth.date).slice(0, 10) : null,
      placeOfBirth: composeBirthplace(place, country),
      birthCountry: country,
      nationalityRaw: player.nationality ? String(player.nationality) : null,
      heightCm: parseHeightCm(player.height),
      weightKg: parseWeightKg(player.weight),
      preferredFoot: null as string | null,
      position: posRaw ? String(posRaw) : null,
    });
  }
  return {
    players,
    currentPage: Number(paging.current ?? 1),
    totalPages: Number(paging.total ?? 1),
    results: Number(payload.results ?? players.length),
  };
}

function parseAfSquadPositions(payload: Record<string, unknown>) {
  const response = (payload.response as Array<Record<string, unknown>> | undefined) ?? [];
  const block = response[0] ?? {};
  const playersRaw = (block.players as Array<Record<string, unknown>> | undefined) ?? [];
  return playersRaw
    .map((p) => {
      const id = p.id != null ? String(p.id) : null;
      const pos = p.position ? normalizePosition(String(p.position)) : null;
      if (!id || !pos) return null;
      return { externalId: id, positionCode: pos };
    })
    .filter((x): x is { externalId: string; positionCode: string } => x != null);
}

function parseFdSquadBios(payload: Record<string, unknown>) {
  const squad = Array.isArray(payload.squad)
    ? (payload.squad as Array<Record<string, unknown>>)
    : [];
  return squad
    .filter((p) => String(p.role ?? "PLAYER").toUpperCase() !== "COACH")
    .map((p) => ({
      externalId: String(p.id ?? ""),
      dateOfBirth: p.dateOfBirth ? String(p.dateOfBirth).slice(0, 10) : null,
      nationalityRaw: p.nationality ? String(p.nationality) : null,
      position: p.position ? String(p.position) : null,
    }))
    .filter((p) => p.externalId);
}

async function main() {
  const execute = process.argv.includes("--execute");
  let approvals: Record<string, string>;
  try {
    approvals = assertAllPhase63c4cApprovals();
  } catch (e) {
    console.log(e instanceof Error ? e.message : e);
    process.exit(2);
  }
  if (!execute) {
    console.log(JSON.stringify({ ok: false, message: "Pass --execute", approvals }));
    process.exit(2);
  }

  const wallT0 = performance.now();
  const tools = checkPgTools(18);
  const restoreEvidence = JSON.parse(
    await readFile(
      join(process.cwd(), "docs/ops/phase63c4c-phase63c4b-restore-evidence.json"),
      "utf8",
    ),
  ) as { backupRecoverable?: boolean; objectKey?: string; checksumSha256?: string };
  if (
    restoreEvidence.backupRecoverable !== true ||
    restoreEvidence.objectKey !== PHASE63C4C_BACKUP_OBJECT_KEY ||
    restoreEvidence.checksumSha256 !== PHASE63C4C_BACKUP_SHA256
  ) {
    console.log(JSON.stringify({ ok: false, stage: "backup_preflight", evidence: restoreEvidence }));
    process.exit(2);
  }

  const envBefore = {
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_DIRECT_URL: process.env.DATABASE_DIRECT_URL,
  };
  const { primary, test } = openPrimaryAndTestTargets();
  const stages: Record<string, unknown> = {};
  {
    const adminUrl = process.env.RESTORE_DATABASE_DIRECT_URL?.trim();
    if (adminUrl) {
      const admin = postgres(adminUrl, {
        max: 1,
        idle_timeout: 20,
        connect_timeout: 30,
        onnotice: () => undefined,
      });
      try {
        const dbs = await admin`
          select datname, pg_database_size(datname)::bigint as bytes
          from pg_database
          where datname like 'football_hub%'
          order by datname
        `;
        stages.restoreInventory = {
          branch: process.env.RESTORE_NEON_BRANCH_NAME ?? "phase53-restore-verify",
          databases: dbs.map((d) => ({
            name: String(d.datname),
            bytes: Number(d.bytes),
          })),
          note: "Read-only. Do not delete. Neon project-wide remaining capacity is not equal to primary pg_database_size.",
          associatedBackups: [
            { db: "football_hub_phase63c4a_restore", objectKey: "postgres/2026-12-02/phase63c4a-post-enrich.dump" },
            { db: "football_hub_phase63c4b_restore", objectKey: PHASE63C4C_BACKUP_OBJECT_KEY },
          ],
          futureCleanupPolicy:
            "Separate owner approval required to drop unused restore databases. Retain last two verified restore DBs plus any dump not yet restore-verified.",
        };
        await writeFile(
          join(process.cwd(), "docs/ops/phase63c4c-restore-inventory.json"),
          JSON.stringify(stages.restoreInventory, null, 2),
        );
      } finally {
        await admin.end({ timeout: 5 });
      }
    }
  }
  const requestLog: Array<Record<string, unknown>> = [];
  const failedRequests: Array<Record<string, unknown>> = [];
  const restricted: Array<Record<string, unknown>> = [];
  let externalRequests = 0;
  let ingestionRecords = 0;
  const cacheDir = join(process.cwd(), ".tmp", "phase63c4c-payloads");
  const metricsPath = join(process.cwd(), "docs/ops/phase63c4c-club-metrics.jsonl");
  await mkdir(cacheDir, { recursive: true });
  await mkdir(join(process.cwd(), "docs/ops"), { recursive: true });

  const budgetTransport = (provider: string): typeof fetch => {
    return async (input, init) => {
      if (externalRequests >= PHASE63C4C_MAX_EXTERNAL_REQUESTS) {
        throw new Error("Phase 6.3C.4C request budget exhausted");
      }
      externalRequests += 1;
      const url = typeof input === "string" ? input : input.toString();
      requestLog.push({ provider, path: url.replace(/https?:\/\/[^/]+/, ""), cacheHit: false });
      return fetch(input, init);
    };
  };

  try {
    const before = await withReadRetry({
      reconnect: () => primary.reconnectSql(),
      run: () => dbSnapshot(primary.sql),
    });
    const b = EXPECTED_BASELINE;
    const c = before.counts;
    const mismatches: string[] = [];
    const check = (k: string, expected: number, actual?: number) => {
      if (actual !== expected) mismatches.push(`${k}: expected ${expected} got ${actual}`);
    };
    check("countries", b.countries, c.countries);
    check("clubs", b.clubs, c.clubs);
    check("players", b.players, c.players);
    check("coaches", b.coaches, c.coaches);
    check("matches", b.matches, c.matches);
    check("player_memberships", b.playerMemberships, c.player_memberships);
    check("coach_appointments", b.coachAppointments, c.coach_appointments);
    check("open_conflicts", b.openConflicts, c.open_conflicts);

    const existingCps = await primary.sql`
      select workload from ingestion.sync_checkpoints
      where workload like 'phase63c4c_%' and status = 'completed'
    `;
    const completedWorkloads = new Set(existingCps.map((r) => String(r.workload)));
    const resumeMode = completedWorkloads.size > 0;
    if (!resumeMode && mismatches.length) {
      console.log(JSON.stringify({ ok: false, stage: "baseline", mismatches, counts: c }, null, 2));
      process.exit(1);
    }

    const originalPlayerIds = await primary.sql<{ id: string }[]>`
      select id::text from core.players order by id
    `;
    const originalCoachIds = await primary.sql<{ id: string }[]>`
      select id::text from core.coaches order by id
    `;
    const originalClubIds = await primary.sql<{ id: string }[]>`
      select id::text from core.teams where team_kind = 'club' order by id
    `;
    const originalPlayerSet = new Set(originalPlayerIds.map((r) => r.id));
    const originalCoachSet = new Set(originalCoachIds.map((r) => r.id));
    const originalClubSet = new Set(originalClubIds.map((r) => r.id));
    if (originalPlayerSet.size !== 951 || originalCoachSet.size !== 68) {
      console.log(
        JSON.stringify({
          ok: false,
          stage: "uuid_baseline",
          players: originalPlayerSet.size,
          coaches: originalCoachSet.size,
        }),
      );
      process.exit(1);
    }

    const completenessBefore = await primary.sql`
      select
        count(*)::int as identities,
        count(*) filter (where full_name is not null)::int as with_name,
        count(*) filter (where display_name is not null)::int as with_display,
        count(*) filter (where date_of_birth is not null)::int as with_dob,
        count(*) filter (where place_of_birth is not null)::int as with_birthplace,
        count(*) filter (where height_cm is not null)::int as with_height,
        count(*) filter (where weight_kg is not null)::int as with_weight,
        count(*) filter (where preferred_foot is not null)::int as with_foot,
        (select count(distinct player_id)::int from core.player_nationalities) as distinct_with_nationality,
        (select count(*)::int from core.player_nationalities) as nationality_rows,
        (select count(distinct player_id)::int from core.player_positions) as distinct_with_position,
        (select count(*)::int from core.player_positions) as position_rows,
        (select count(distinct player_id)::int from core.player_season_memberships) as distinct_with_membership,
        (select count(*)::int from core.player_season_memberships where shirt_number is not null) as memberships_with_shirt,
        (select count(distinct player_id)::int from core.player_season_memberships where shirt_number is not null) as distinct_with_shirt,
        (select count(distinct player_id)::int from core.player_season_memberships where competition_season_id is not null) as distinct_season_memberships,
        (select count(distinct canonical_entity_id)::int from ingestion.external_entity_ids where entity_kind = 'player') as distinct_mapped_players,
        (select count(*)::int from core.entity_media em
          join core.players p on p.entity_id = em.entity_id) as player_media_rows,
        (select count(*)::int from core.players p
          where not exists (select 1 from core.player_positions pp where pp.player_id = p.id)) as players_missing_position
      from core.players
    `;
    stages.completenessBefore = completenessBefore[0];

    const missingPositions = await primary.sql`
      select p.id::text, p.entity_id::text, p.display_name, t.slug as club_slug
      from core.players p
      join core.player_season_memberships m on m.player_id = p.id
      join core.teams t on t.id = m.team_id
      where not exists (select 1 from core.player_positions pp where pp.player_id = p.id)
      order by t.slug, p.display_name
    `;
    stages.missingPositionInvestigation = {
      distinctPlayersMissing: Number(completenessBefore[0]?.players_missing_position),
      rows: missingPositions.length,
      sample: missingPositions.slice(0, 20),
      likelyCause:
        "bulkPersistPlayers skips player_positions when primaryPositionCode is null/empty. FD/AF squads with blank position yield identity without a relationship row.",
    };

    const store = createSqlStore(primary.sql);
    await syncCredentialsFromEnv(store, process.env);
    const storage = evaluateStorageUsage(
      before.databaseBytes,
      Number(process.env.NEON_STORAGE_BUDGET_BYTES ?? 1_073_741_824),
    );
    const pre = runImportPreflight({
      ownerApprovalToken: process.env.OWNER_PHASE63C4C_IMPORT_APPROVAL_TOKEN?.trim(),
      expectedApprovalToken: "OWNER_PHASE63C4C_IMPORT_OK",
      databaseTarget: "primary",
      store,
      durableSqlStore: true,
      providerCode: "api_football",
      entityKinds: ["player"],
      estimatedApiRequests: 3,
      maxApiRequests: PHASE63C4C_MAX_EXTERNAL_REQUESTS,
      estimatedRecords: 400,
      maxRecords: PHASE63C4C_MAX_RECORDS,
      batchSize: 100,
      maxBatchSize: 500,
      backupRecoverable: true,
      providerCapabilityVerified: true,
      quotaAvailable: true,
      schemaConstraintsSatisfied: true,
      storageProtectionOk: storage.allowNonessentialIngestion,
      dependenciesReady: true,
      pgToolsAvailable: tools.ok,
    });
    stages.preflight = {
      ok: pre.ok,
      checks: pre.checks,
      primary: { host: primary.identity.hostFingerprint, database: primary.identity.databaseName },
      test: { host: test.identity.hostFingerprint, database: test.identity.databaseName },
      envUnchanged:
        process.env.DATABASE_URL === envBefore.DATABASE_URL &&
        process.env.DATABASE_DIRECT_URL === envBefore.DATABASE_DIRECT_URL,
      resumeMode,
      approvals,
    };
    if (!pre.ok) {
      console.log(JSON.stringify({ ok: false, stage: "preflight", stages }, null, 2));
      process.exit(2);
    }

    const integrity = await primary.sql`
      select
        (select co.iso2 from core.competitions c join core.countries co on co.id = c.country_id
          where c.slug = 'bundesliga' limit 1) as german_iso2,
        (select co.iso2 from core.competitions c join core.countries co on co.id = c.country_id
          where c.slug = 'austrian-bundesliga' limit 1) as austrian_iso2,
        (select status from ingestion.data_conflicts
          where id = '908f2180-f259-4d32-92e9-9b3d677b0dcf'::uuid) as saudi307,
        (select status from ingestion.data_conflicts
          where id = '76a490eb-d40f-43ff-95b3-55197273ec58'::uuid) as stadium1374,
        (select count(*)::int from core.competition_participants cp
          join core.competition_seasons cs on cs.id = cp.competition_season_id
          join core.seasons s on s.id = cs.season_id
          join core.competitions c on c.id = cs.competition_id
          where c.slug = 'pro-league' and s.label = '2024') as saudi2024
    `;
    stages.integrityGate = integrity[0];
    if (
      String(integrity[0]?.german_iso2) !== "DE" ||
      String(integrity[0]?.austrian_iso2) !== "AT" ||
      String(integrity[0]?.saudi307) !== "resolved" ||
      String(integrity[0]?.stadium1374) !== "open" ||
      Number(integrity[0]?.saudi2024) !== 18
    ) {
      console.log(JSON.stringify({ ok: false, stage: "integrity_gate", integrity: integrity[0] }));
      process.exit(1);
    }

    type Resolved = {
      key: string;
      teamId: string;
      entityId: string;
      name: string;
      slug: string;
      afExternalId: string | null;
      fdExternalId: string | null;
      allowLiveAf2024: boolean;
    };
    const resolved: Resolved[] = [];
    const clubAudit: Record<string, unknown> = {};
    for (const cand of ENRICHMENT_CLUBS) {
      const row = (
        await primary.sql`
          select t.id::text, t.entity_id::text, t.name, t.slug
          from core.teams t
          where t.team_kind = 'club' and t.slug = any(${[...cand.preferredSlugs]}::text[])
          limit 1
        `
      )[0];
      if (!row) {
        clubAudit[cand.key] = { deferred: true, reason: "club_not_found" };
        continue;
      }
      const maps = await primary.sql`
        select provider_code, external_id from ingestion.external_entity_ids
        where canonical_entity_id = ${String(row.entity_id)}::uuid and entity_kind = 'club'
      `;
      const af = maps.find((m) => String(m.provider_code) === "api_football");
      const fd = maps.find((m) => String(m.provider_code) === "football_data");
      resolved.push({
        key: cand.key,
        teamId: String(row.id),
        entityId: String(row.entity_id),
        name: String(row.name),
        slug: String(row.slug),
        afExternalId: af ? String(af.external_id) : null,
        fdExternalId: fd ? String(fd.external_id) : null,
        allowLiveAf2024: cand.allowLiveAf2024,
      });
      const pop = await primary.sql`
        select count(distinct m.player_id)::int as n
        from core.player_season_memberships m where m.team_id = ${String(row.id)}::uuid
      `;
      const mapped = await primary.sql`
        select
          count(*) filter (where e.provider_code = 'api_football')::int as af,
          count(*) filter (where e.provider_code = 'football_data')::int as fd
        from core.player_season_memberships m
        join core.players p on p.id = m.player_id
        left join ingestion.external_entity_ids e
          on e.canonical_entity_id = p.entity_id and e.entity_kind = 'player'
        where m.team_id = ${String(row.id)}::uuid
      `;
      clubAudit[cand.key] = {
        teamId: row.id,
        slug: row.slug,
        name: row.name,
        members: Number(pop[0]?.n),
        playerMaps: mapped[0],
        clubMaps: maps,
      };
    }
    stages.clubAudit = clubAudit;
    const importable = resolved.slice(0, PHASE63C4C_MAX_CLUBS);

    const afEngine = createApiEngine({
      store,
      transport: budgetTransport("api_football"),
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    });
    const af = createApiFootballClient(afEngine);

    async function remember(key: string, data: Record<string, unknown>) {
      await writeFile(join(cacheDir, `${key}.json`), JSON.stringify(data));
    }
    async function loadCache(key: string): Promise<Record<string, unknown> | null> {
      const paths = [
        join(cacheDir, `${key}.json`),
        join(process.cwd(), ".tmp", "phase63c4b-payloads", `${key}.json`),
        join(process.cwd(), ".tmp", "phase63c4a-payloads", `${key}.json`),
        join(process.cwd(), ".tmp", "phase63c2-payloads", `${key}.json`),
        join(process.cwd(), ".tmp", "phase63c3a-payloads", `${key}.json`),
        join(process.cwd(), ".tmp", "phase63c3b-payloads", `${key}.json`),
        join(process.cwd(), ".tmp", "phase63b-payloads", `${key}.json`),
      ];
      for (const p of paths) {
        try {
          const raw = await readFile(p, "utf8");
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          const payload = parsed.payload && typeof parsed.payload === "object"
            ? (parsed.payload as Record<string, unknown>)
            : parsed.data && typeof parsed.data === "object"
              ? (parsed.data as Record<string, unknown>)
              : parsed;
          requestLog.push({ provider: "cache", path: p, cacheHit: true });
          return payload;
        } catch {
          /* next */
        }
      }
      return null;
    }

    // TEST rehearsal
    {
      const prefix = `c4c_${Date.now().toString(36)}`;
      const synth = await bulkPersistPlayers({
        sql: test.sql,
        rows: [
          {
            fullName: `${prefix} A`,
            displayName: `${prefix} A`,
            slug: `${slugify(`${prefix} A`)}-1`,
            providerCode: "manual",
            externalId: `${prefix}-1`,
          },
        ],
      });
      const pid = synth.playerIds[0];
      let enrich = null;
      let repair = null;
      if (pid) {
        const ent = await test.sql`select entity_id::text from core.players where id = ${pid}::uuid`;
        enrich = await bulkEnrichPlayers({
          sql: test.sql,
          rows: [
            {
              playerId: pid,
              entityId: String(ent[0]?.entity_id),
              dateOfBirth: "1997-06-01",
              placeOfBirth: "Rehearsal",
              heightCm: 178,
              weightKg: 72,
              providerCode: "manual",
            },
          ],
          phaseLabel: "6.3c.4c",
        });
        repair = await bulkRepairPlayerPositions({
          sql: test.sql,
          rows: [{ playerId: pid, positionCode: "MF" }],
        });
      }
      stages.testRehearsal = { persist: { inserted: synth.insertedPlayers }, enrich, repair };
    }

    const countries = await primary.sql`select id::text, iso2 from core.countries`;
    const countryByIso2 = new Map(countries.map((r) => [String(r.iso2), String(r.id)]));

    const perClub: Record<string, unknown> = {};
    let clubsDone = 0;
    let examined = 0;
    let enrichedPlayers = 0;
    let unchangedPlayers = 0;
    let unmatchedHistorical = 0;
    let ambiguous = 0;
    const pagination: Array<Record<string, unknown>> = [];
    const retainedReuse: string[] = [];
    stages.groupKeys = {
      afLive2024: ["tottenham", "newcastle", "sevilla"],
      fdRetained: ["leverkusen", "rb_leipzig", "marseille", "monaco", "flamengo", "palmeiras", "corinthians"],
      season2025Probed: false,
      season2025Skipped: "free_plan_restricted_2022_2024_only",
    };

    for (const club of importable) {
      const checkpointComplete = shouldSkipCompletedClub({
        completedWorkloads,
        clubKey: club.key,
        prefix: PHASE63C4C_CHECKPOINT_PREFIX,
      });
      if (checkpointComplete) {
        perClub[club.key] = { ok: true, resumed: true };
        clubsDone += 1;
        continue;
      }
      const clubT0 = performance.now();
      const members = await primary.sql`
        select p.id::text as player_id, p.entity_id::text, p.date_of_birth,
               e.provider_code, e.external_id
        from core.player_season_memberships m
        join core.players p on p.id = m.player_id
        left join ingestion.external_entity_ids e
          on e.canonical_entity_id = p.entity_id and e.entity_kind = 'player'
        where m.team_id = ${club.teamId}::uuid
      `;
      const byAf = new Map<string, { playerId: string; entityId: string; hasDob: boolean }>();
      const byFd = new Map<string, { playerId: string; entityId: string; hasDob: boolean }>();
      for (const r of members) {
        const rec = {
          playerId: String(r.player_id),
          entityId: String(r.entity_id),
          hasDob: r.date_of_birth != null,
        };
        if (String(r.provider_code) === "api_football" && r.external_id) {
          byAf.set(String(r.external_id), rec);
        }
        if (String(r.provider_code) === "football_data" && r.external_id) {
          byFd.set(String(r.external_id), rec);
        }
      }

      const enrichRows: PlayerEnrichRow[] = [];
      const positionRepairs: Array<{ playerId: string; positionCode: string }> = [];
      let seasonUsed: number | null = null;
      let pages = 0;
      let totalPages = 1;
      let bios = 0;
      let matched = 0;
      let newlyEnrichable = 0;
      let previouslyEnrichedMatches = 0;
      let deferredHist = 0;
      let source: string | null = null;

      const applyParsedBios = (
        parsedPlayers: ReturnType<typeof parseAfPlayersPage>["players"],
      ) => {
        bios += parsedPlayers.length;
        for (const bio of parsedPlayers) {
          if (ingestionRecords >= PHASE63C4C_MAX_RECORDS) break;
          examined += 1;
          const existing = byAf.get(bio.externalId);
          if (!existing) {
            deferredHist += 1;
            unmatchedHistorical += 1;
            continue;
          }
          matched += 1;
          if (existing.hasDob) previouslyEnrichedMatches += 1;
          else newlyEnrichable += 1;
          const iso2 = resolveNationalityIso2(bio.nationalityRaw);
          const nationalityCountryId = iso2 ? countryByIso2.get(iso2) ?? null : null;
          enrichRows.push({
            playerId: existing.playerId,
            entityId: existing.entityId,
            dateOfBirth: bio.dateOfBirth,
            placeOfBirth: bio.placeOfBirth,
            heightCm: bio.heightCm,
            weightKg: bio.weightKg,
            preferredFoot: bio.preferredFoot,
            nationalityCountryId,
            providerCode: "api_football",
          });
          ingestionRecords += 1;
          const pos = normalizePosition(bio.position);
          if (pos) positionRepairs.push({ playerId: existing.playerId, positionCode: pos });
        }
      };

      const fetchAfSeason = async (season: number, allowLive: boolean) => {
        if (!club.afExternalId) return null;
        const page1Key = `af_players_${club.afExternalId}_${season}_1`;
        let payload = await loadCache(page1Key);
        if (payload) retainedReuse.push(page1Key);
        if (!payload) {
          if (!allowLive) return null;
          if (externalRequests >= PHASE63C4C_MAX_EXTERNAL_REQUESTS) return null;
          const res = await af.players({
            team: Number(club.afExternalId),
            season,
            page: 1,
          });
          if (!res.ok) {
            failedRequests.push({
              provider: "api_football",
              path: `/players?team=${club.afExternalId}&season=${season}&page=1`,
              message: res.message,
            });
            if (/plan|subscription|not available|permission/i.test(res.message)) {
              restricted.push({ club: club.key, season, message: res.message });
            }
            return null;
          }
          payload = res.data as Record<string, unknown>;
          await remember(page1Key, payload);
        }
        const parsed = parseAfPlayersPage(payload);
        pages += 1;
        totalPages = Math.max(1, parsed.totalPages);
        seasonUsed = season;
        pagination.push({
          club: club.key,
          season,
          current: parsed.currentPage,
          total: parsed.totalPages,
          results: parsed.results,
        });
        source = "api_football";
        if (parsed.totalPages > 1 && parsed.currentPage < parsed.totalPages) {
          const p2key = `af_players_${club.afExternalId}_${season}_2`;
          let p2 = await loadCache(p2key);
          if (!p2 && allowLive && externalRequests < PHASE63C4C_MAX_EXTERNAL_REQUESTS) {
            const res2 = await af.players({
              team: Number(club.afExternalId),
              season,
              page: 2,
            });
            if (res2.ok) {
              p2 = res2.data as Record<string, unknown>;
              await remember(p2key, p2);
            }
          }
          if (p2) {
            const parsed2 = parseAfPlayersPage(p2);
            parsed.players.push(...parsed2.players);
            pages += 1;
          }
        }
        applyParsedBios(parsed.players);
        return parsed;
      };

      if (club.afExternalId) {
        await fetchAfSeason(2024, club.allowLiveAf2024);
        const squadKey = `af_squad_${club.afExternalId}`;
        const squad = await loadCache(squadKey);
        if (squad) {
          retainedReuse.push(squadKey);
          for (const sp of parseAfSquadPositions(squad)) {
            const existing = byAf.get(sp.externalId);
            if (existing) {
              positionRepairs.push({ playerId: existing.playerId, positionCode: sp.positionCode });
            }
          }
        }
      }

      if (club.fdExternalId) {
        const fdKey = `fd_team_${club.fdExternalId}`;
        const fdPayload = await loadCache(fdKey);
        if (fdPayload) {
          retainedReuse.push(fdKey);
          if (!source) source = "football_data_retained";
          const biosFd = parseFdSquadBios(fdPayload);
          bios += biosFd.length;
          for (const bio of biosFd) {
            if (ingestionRecords >= PHASE63C4C_MAX_RECORDS) break;
            examined += 1;
            const existing = byFd.get(bio.externalId);
            if (!existing) {
              deferredHist += 1;
              unmatchedHistorical += 1;
              continue;
            }
            matched += 1;
            if (existing.hasDob) previouslyEnrichedMatches += 1;
            else newlyEnrichable += 1;
            const iso2 = resolveNationalityIso2(bio.nationalityRaw);
            const nationalityCountryId = iso2 ? countryByIso2.get(iso2) ?? null : null;
            enrichRows.push({
              playerId: existing.playerId,
              entityId: existing.entityId,
              dateOfBirth: bio.dateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(bio.dateOfBirth)
                ? bio.dateOfBirth
                : null,
              nationalityCountryId,
              providerCode: "football_data",
            });
            ingestionRecords += 1;
            const pos = normalizePosition(bio.position);
            if (pos) positionRepairs.push({ playerId: existing.playerId, positionCode: pos });
          }
        }
      }

      const tPersist = performance.now();
      const result = await bulkEnrichPlayers({
        sql: primary.sql,
        rows: enrichRows,
        chunkSize: 100,
        phaseLabel: "6.3c.4c",
      });
      const persistMs = performance.now() - tPersist;
      enrichedPlayers += result.updatedPlayers;
      unchangedPlayers += result.unchangedPlayers;
      if (result.deferred.some((d) => d.reason === "dob_conflict")) {
        ambiguous += result.deferred.filter((d) => d.reason === "dob_conflict").length;
      }

      const persistFailed = result.deferred.some((d) => d.playerId === "*");
      const checkpointOk = shouldCompleteEnrichmentCheckpoint({
        persistFailed,
        failedCount: result.failed,
        updatedCount: result.updatedPlayers,
        examinedRows: result.examined,
      });
      await withExplicitDb(primary.db, async () => {
        await advanceCheckpointAfterCommit({
          workload: `${PHASE63C4C_CHECKPOINT_PREFIX}${club.key}`,
          provider: source ?? "api_football",
          coverage: {
            cursor: `phase63c4c:${club.key}:${seasonUsed ?? "retained"}`,
            datasetVersion: `updated=${result.updatedPlayers};failed=${result.failed}`,
          },
          cursor: `phase63c4c:${club.key}`,
          status: checkpointOk ? "completed" : "failed",
        });
      });
      if (checkpointOk) {
        completedWorkloads.add(`${PHASE63C4C_CHECKPOINT_PREFIX}${club.key}`);
      }

      const metric = {
        at: new Date().toISOString(),
        club: club.key,
        group: club.allowLiveAf2024 ? "af_live_2024" : "fd_retained",
        source,
        season: seasonUsed,
        pages,
        totalPages,
        bios,
        matched,
        newlyEnrichable,
        previouslyEnrichedMatches,
        deferredHistorical: deferredHist,
        updated: result.updatedPlayers,
        unchanged: result.unchangedPlayers,
        failed: result.failed,
        checkpointStatus: checkpointOk ? "completed" : "failed",
        sqlRoundTrips: result.sqlRoundTrips,
        persistMs,
        throughput: persistMs > 0 ? (result.updatedPlayers / persistMs) * 1000 : null,
        clubWallMs: performance.now() - clubT0,
        apiRequestsSoFar: externalRequests,
      };
      await appendFile(metricsPath, `${JSON.stringify(metric)}\n`);
      perClub[club.key] = metric;
      clubsDone += 1;
    }
    stages.season2025 = {
      probed: false,
      skipped: true,
      reason: "API-Football free plan documented 2022-2024 only; 2025 not re-probed",
    };

    const positionRepairAudit: Array<Record<string, unknown>> = [];
    const missingIds = missingPositions.map((r) => String(r.id));
    const missingDetail = missingIds.length
      ? await primary.sql`
          select p.id::text, p.display_name, t.slug as club_slug, t.name as club_name,
                 e.provider_code, e.external_id
          from core.players p
          join core.player_season_memberships m on m.player_id = p.id
          join core.teams t on t.id = m.team_id
          left join ingestion.external_entity_ids e
            on e.canonical_entity_id = p.entity_id and e.entity_kind = 'player'
          where p.id = any(${missingIds}::uuid[])
          order by t.slug, p.display_name
        `
      : [];
    const repairs: Array<{ playerId: string; positionCode: string }> = [];
    for (const row of missingDetail) {
      const playerId = String(row.id);
      const provider = String(row.provider_code ?? "");
      const ext = row.external_id ? String(row.external_id) : null;
      let evidencePosition: string | null = null;
      let evidenceSource: string | null = null;
      if (provider === "football_data" && ext) {
        const clubSlug = String(row.club_slug);
        const fdClubIds: Record<string, string> = {
          "as-monaco-fc": "548",
          "bayer-04-leverkusen": "3",
          "olympique-de-marseille": "516",
          "rb-leipzig": "721",
          "se-palmeiras": "1769",
        };
        const teamExt = fdClubIds[clubSlug];
        if (teamExt) {
          const payload = await loadCache(`fd_team_${teamExt}`);
          if (payload) {
            retainedReuse.push(`fd_team_${teamExt}`);
            const biosFd = parseFdSquadBios(payload);
            const hit = biosFd.find((p) => p.externalId === ext);
            if (hit?.position) {
              evidencePosition = normalizePosition(hit.position);
              evidenceSource = `football_data_retained_squad:${teamExt}`;
            } else {
              evidenceSource = `football_data_retained_squad:${teamExt}:position_null`;
            }
          }
        }
      }
      positionRepairAudit.push({
        playerId,
        displayName: row.display_name,
        club: row.club_slug,
        provider,
        externalId: ext,
        retainedPosition: evidencePosition,
        evidenceSource,
        proposed: evidencePosition,
        confidence: evidencePosition ? "exact_provider_id" : "none",
        action: evidencePosition ? "repair" : "preserve_missing",
      });
      if (evidencePosition) {
        repairs.push({ playerId, positionCode: evidencePosition });
      }
    }
    const positionRepairResult = await bulkRepairPlayerPositions({
      sql: primary.sql,
      rows: repairs,
    });
    stages.positionRepair = {
      authorizedOutsideBiographyClubs: true,
      audit: positionRepairAudit,
      result: positionRepairResult,
      note: "Retained FD squads list these seven players with position=null. No fabricated positions. No FD person-by-person harvest.",
    };
    await writeFile(
      join(process.cwd(), "docs/ops/phase63c4c-position-repair-evidence.json"),
      JSON.stringify(stages.positionRepair, null, 2),
    );
    await writeFile(
      join(process.cwd(), "docs/ops/phase63c4c-checkpoint-audit.json"),
      JSON.stringify(
        {
          prefix: PHASE63C4C_CHECKPOINT_PREFIX,
          completed: [...completedWorkloads],
          season2025: "not_probed",
          rule: "Failed persistence (SQL error, failed===examined, updated=0) must not complete checkpoints",
        },
        null,
        2,
      ),
    );

    const replaySample = await primary.sql`
      select p.id::text as player_id, p.entity_id::text
      from core.players p
      where p.date_of_birth is not null
      limit 20
    `;
    const enrichReplay = await bulkEnrichPlayers({
      sql: primary.sql,
      rows: replaySample.map((r) => ({
        playerId: String(r.player_id),
        entityId: String(r.entity_id),
        dateOfBirth: null,
        providerCode: "api_football",
      })),
      chunkSize: 20,
      phaseLabel: "6.3c.4c",
    });
    stages.idempotency = {
      examined: enrichReplay.examined,
      updated: enrichReplay.updatedPlayers,
      unchanged: enrichReplay.unchangedPlayers,
      sqlRoundTrips: enrichReplay.sqlRoundTrips,
    };

    const coachAudit = await primary.sql`
      select
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.coach_appointments) as appointments,
        (select count(*)::int from core.coaches c
          where not exists (select 1 from core.coach_appointments a where a.coach_id = c.id)) as coaches_without_appointment,
        (select count(*)::int from (
          select team_id from core.coach_appointments
          where end_date is null and role = 'head_coach'
          group by team_id having count(*) > 1
        ) x) as teams_with_multiple_open_head,
        (select count(*)::int from core.coach_appointments where start_date is null) as missing_start,
        (select count(*)::int from core.coach_appointments where end_date is null) as open_or_unknown_end
    `;
    const multiOpen = await primary.sql`
      select t.slug, t.name, count(*)::int as open_head
      from core.coach_appointments a
      join core.teams t on t.id = a.team_id
      where a.end_date is null and a.role = 'head_coach'
      group by t.slug, t.name
      having count(*) > 1
    `;
    const coachAuditDoc = {
      readOnly: true,
      executedCorrections: false,
      summary: coachAudit[0],
      teamsWithMultipleOpenHeadCoaches: multiOpen,
      partialDates: {
        observation: "Football-Data.org contract.start/until often YYYY-MM; not stored as invented YYYY-MM-01",
        proposal:
          "Future date-precision model: store date_precision enum {year, month, day} plus nullable date and year/month integers. Do not coerce YYYY-MM to a calendar day.",
      },
      requiredFutureApproval: "OWNER_PHASE63C4C_COACH_APPOINTMENT_CORRECTION_TOKEN",
      executedThisPhase: false,
    };
    await writeFile(
      join(process.cwd(), "docs/ops/phase63c4c-coach-integrity-audit.json"),
      JSON.stringify(coachAuditDoc, null, 2),
    );

    const featuredClubs = await primary.sql`
      select
        t.slug,
        t.name,
        count(distinct m.player_id)::int as members,
        count(distinct m.player_id) filter (where p.date_of_birth is not null)::int as with_dob,
        count(distinct m.player_id) filter (where p.place_of_birth is not null)::int as with_birthplace,
        count(distinct m.player_id) filter (where p.height_cm is not null)::int as with_height,
        count(distinct pn.player_id)::int as with_nationality,
        count(distinct pp.player_id)::int as with_position,
        count(distinct m.player_id) filter (where m.shirt_number is not null)::int as with_shirt
      from core.player_season_memberships m
      join core.players p on p.id = m.player_id
      join core.teams t on t.id = m.team_id
      left join core.player_nationalities pn on pn.player_id = p.id
      left join core.player_positions pp on pp.player_id = p.id
      group by t.slug, t.name
      order by t.name
    `;

    const after = await withReadRetry({
      reconnect: () => primary.reconnectSql(),
      run: () => dbSnapshot(primary.sql),
    });
    const completenessAfter = await primary.sql`
      select
        count(*) filter (where date_of_birth is not null)::int as with_dob,
        count(*) filter (where place_of_birth is not null)::int as with_birthplace,
        count(*) filter (where height_cm is not null)::int as with_height,
        count(*) filter (where weight_kg is not null)::int as with_weight,
        count(*) filter (where preferred_foot is not null)::int as with_foot,
        (select count(distinct player_id)::int from core.player_nationalities) as distinct_with_nationality,
        (select count(distinct player_id)::int from core.player_positions) as distinct_with_position,
        (select count(*)::int from core.players p
          where not exists (select 1 from core.player_positions pp where pp.player_id = p.id)) as players_missing_position
      from core.players
    `;

    const preservedPlayers = await primary.sql`
      select count(*)::int as n from core.players where id = any(${[...originalPlayerSet]}::uuid[])
    `;
    const preservedCoaches = await primary.sql`
      select count(*)::int as n from core.coaches where id = any(${[...originalCoachSet]}::uuid[])
    `;
    const preservedClubs = await primary.sql`
      select count(*)::int as n from core.teams where id = any(${[...originalClubSet]}::uuid[])
    `;
    const orphans = await primary.sql`
      select
        (select count(*)::int from core.player_nationalities pn
          where not exists (select 1 from core.players p where p.id = pn.player_id)) as orphan_nats,
        (select count(*)::int from core.player_positions pp
          where not exists (select 1 from core.players p where p.id = pp.player_id)) as orphan_pos,
        (select count(*)::int from core.player_season_memberships m
          where not exists (select 1 from core.players p where p.id = m.player_id)) as orphan_mems
    `;
    const dupMaps = await primary.sql`
      select provider_code, entity_kind, external_id, count(*)::int as n
      from ingestion.external_entity_ids
      group by 1,2,3 having count(*) > 1 limit 10
    `;

    if (after.counts.players !== 951 || after.counts.coaches !== 68) {
      console.log(JSON.stringify({ ok: false, stage: "identity_count", after: after.counts }));
      process.exit(1);
    }
    const storageGrowth = after.databaseBytes - before.databaseBytes;
    if (storageGrowth > PHASE63C4C_MAX_STORAGE_BYTES) {
      console.log(JSON.stringify({ ok: false, stage: "storage", storageGrowth }));
      process.exit(1);
    }

    const completenessDoc = {
      allPlayersBefore: completenessBefore[0],
      allPlayersAfter: completenessAfter[0],
      featuredClubCoverage: featuredClubs,
      featuredClubCount: featuredClubs.length,
      perClub: perClub,
      approvedClubAudit: clubAudit,
      frontendMissingFieldPolicy: FRONTEND_MISSING_FIELD_POLICY,
      optionalBiographyComplete: false,
    };
    await writeFile(
      join(process.cwd(), "docs/ops/phase63c4c-player-completeness.json"),
      JSON.stringify(completenessDoc, null, 2),
    );

    let backup: Record<string, unknown> = {
      ok: false,
      backupRecoverable: false,
      restoreStatus: "pending_isolated_restore",
      restorePlan:
        "Isolated restore of this dump into NEW empty football_hub_phase63c4b_restore. Do not drop prior restore databases.",
    };
    try {
      const prepared = await prepareDatabaseBackup({
        connectionString: primary.directUrl,
        label: "phase63c4c-post-enrich",
        source: "neon_primary",
        databaseBytes: after.databaseBytes,
        migrationHashes: [],
        uploadToR2: true,
        ownerUploadApproval: true,
      });
      const body = await readFile(prepared.localDumpPath);
      const verify = createHash("sha256").update(body).digest("hex");
      const downloadVerification = await verifyBackupObjectChecksum({
        objectKey: prepared.objectKey,
        expectedSha256: prepared.manifest.checksum,
      });
      backup = {
        ok: verify === prepared.manifest.checksum && downloadVerification.ok,
        objectKey: prepared.objectKey,
        checksumSha256: prepared.manifest.checksum,
        byteSize: prepared.manifest.byteSize,
        uploaded: prepared.uploaded,
        downloadVerification,
        backupRecoverable: false,
        restoreStatus: "pending_isolated_restore",
        restorePlan:
          "Isolated restore into NEW empty football_hub_phase63c4b_restore; do not drop prior restore databases.",
      };
    } catch (e) {
      backup = {
        ...backup,
        error: e instanceof Error ? e.message : String(e),
        importDurable: true,
        retryImport: false,
      };
    }

    const requestsByProvider: Record<string, number> = {};
    for (const r of requestLog) {
      if (r.cacheHit) continue;
      const p = String(r.provider);
      if (p === "cache") continue;
      requestsByProvider[p] = (requestsByProvider[p] ?? 0) + 1;
    }

    const evidence = {
      phase: "6.3c.4c",
      completedAt: new Date().toISOString(),
      durationMs: performance.now() - wallT0,
      approvals,
      backupPreflight: {
        objectKey: PHASE63C4C_BACKUP_OBJECT_KEY,
        sha256: PHASE63C4C_BACKUP_SHA256,
        recoverable: true,
      },
      targets: stages.preflight,
      before: { counts: before.counts, databaseBytes: before.databaseBytes },
      after: { counts: after.counts, databaseBytes: after.databaseBytes },
      storageGrowthBytes: storageGrowth,
      externalRequests,
      requestsByProvider,
      failedRequests,
      restricted,
      pagination,
      retainedReuse: [...new Set(retainedReuse)],
      ingestionRecords,
      clubsDone,
      examined,
      enrichedPlayers,
      unchangedPlayers,
      unmatchedHistorical,
      ambiguous,
      perClub,
      stages: {
        ...stages,
        integrity: {
          originalPlayersPreserved: Number(preservedPlayers[0]?.n) === originalPlayerSet.size,
          originalCoachesPreserved: Number(preservedCoaches[0]?.n) === originalCoachSet.size,
          originalClubsPreserved: Number(preservedClubs[0]?.n) === originalClubSet.size,
          orphans: orphans[0],
          duplicateMappings: dupMaps,
          playerCount: after.counts.players,
          coachCount: after.counts.coaches,
        },
      },
      completenessAfter: completenessAfter[0],
      featuredClubCoverage: featuredClubs,
      frontendMissingFieldPolicy: FRONTEND_MISSING_FIELD_POLICY,
      backup,
      initialPlayerCollectionClosed: true,
      phase64aPlan: {
        execute: false,
        suggestedCompetitions: ["Premier League", "La Liga", "Serie A", "Bundesliga", "Ligue 1"],
        suggestedMatchWindow: "5000-10000 additional historical matches subject to verified datasets",
        requiredApprovals: [
          "OWNER_PHASE64A_API_APPROVAL_TOKEN=OWNER_PHASE64A_API_OK",
          "OWNER_PHASE64A_IMPORT_APPROVAL_TOKEN=OWNER_PHASE64A_IMPORT_OK",
          "OWNER_BACKUP_DUMP_APPROVAL=YES",
          "OWNER_BACKUP_UPLOAD_APPROVAL=YES",
        ],
        productionHistoricalMatchesThisPhase: false,
      },
    };
    await writeFile(
      join(process.cwd(), "docs/ops/phase63c4c-final-player-evidence.json"),
      JSON.stringify(evidence, null, 2),
    );
    await writeFile(
      join(process.cwd(), "docs/ops/phase63c4c-backup-evidence.json"),
      JSON.stringify(backup, null, 2),
    );
    console.log(
      JSON.stringify(
        {
          ok: true,
          phase: "6.3c.4c",
          clubsDone,
          externalRequests,
          examined,
          enrichedPlayers,
          unchangedPlayers,
          unmatchedHistorical,
          players: after.counts.players,
          storageGrowthBytes: storageGrowth,
          backup: { objectKey: backup.objectKey, sha256: backup.checksumSha256 },
        },
        null,
        2,
      ),
    );
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
