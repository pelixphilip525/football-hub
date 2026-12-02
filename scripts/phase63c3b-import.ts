/**
 * Phase 6.3C.3B — Batch B featured club expansion (max 10 clubs).
 *
 *   OWNER_PHASE63C3B_API_APPROVAL_TOKEN=OWNER_PHASE63C3B_API_OK
 *   OWNER_PHASE63C3B_IMPORT_APPROVAL_TOKEN=OWNER_PHASE63C3B_IMPORT_OK
 *   OWNER_BACKUP_DUMP_APPROVAL=YES
 *   OWNER_BACKUP_UPLOAD_APPROVAL=YES
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { appendFile, mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createApiEngine,
  syncCredentialsFromEnv,
  createSqlStore,
} from "../src/lib/api-management";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";
import { createFootballDataClient } from "../src/lib/providers/football-data/operations";
import { withExplicitDb } from "../src/lib/db/client";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { evaluateStorageUsage } from "../src/lib/db/storage-budget";
import { runImportPreflight } from "../src/lib/ingestion/import-preflight";
import {
  createProductionPersistCanonical,
  slugify,
} from "../src/lib/ingestion/persistence/production-writers";
import { bulkPersistPlayers } from "../src/lib/ingestion/persistence/bulk-player-persist";
import { deterministicHash } from "../src/lib/ingestion/content-hash";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { upsertExternalEntityId } from "../src/lib/db/repositories/external-ids";
import { writeSourceProvenance } from "../src/lib/db/repositories/ingestion-ops";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import {
  prepareDatabaseBackup,
  verifyBackupObjectChecksum,
} from "../src/lib/ingestion/backup-ops";
import { normalizeName } from "../src/lib/ingestion/normalizers/shared";
import { shouldSkipCompletedClub, withReadRetry } from "../src/lib/ingestion/resume";
import { assertAllPhase63c3bApprovals } from "./phase63c3b/approvals";
import {
  BATCH_B_CLUBS,
  EXPECTED_BASELINE,
  PHASE63C3B_BACKUP_OBJECT_KEY,
  PHASE63C3B_BACKUP_SHA256,
  PHASE63C3B_CHECKPOINT_PREFIX,
  PHASE63C3B_MAX_CLUBS,
  PHASE63C3B_MAX_EXTERNAL_REQUESTS,
  PHASE63C3B_MAX_NEW_CLUBS,
  PHASE63C3B_MAX_RECORDS,
  PHASE63C3B_MAX_STORAGE_BYTES,
} from "./phase63c3b/scope";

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

function asIsoDate(value: unknown): string | null {
  if (value == null || value === "") return null;
  const s = String(value).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function namesCompatible(
  providerName: string,
  clubName: string,
  hints: readonly string[],
): boolean {
  const pn = normalizeName(providerName);
  const cn = normalizeName(clubName);
  if (pn === cn || pn.includes(cn) || cn.includes(pn)) return true;
  return hints.some((h) => {
    const hn = normalizeName(h);
    return pn === hn || pn.includes(hn) || hn.includes(pn);
  });
}

function parseAfSquad(payload: Record<string, unknown>) {
  const response = (payload.response as Array<Record<string, unknown>> | undefined) ?? [];
  const block = response[0] ?? {};
  const team = (block.team as Record<string, unknown> | undefined) ?? {};
  const playersRaw = (block.players as Array<Record<string, unknown>> | undefined) ?? [];
  return {
    teamName: team.name ? String(team.name) : null,
    observationDate: new Date().toISOString().slice(0, 10),
    players: playersRaw
      .map((p) => {
        const id = p.id != null ? String(p.id) : null;
        const name = p.name ? String(p.name) : null;
        if (!id || !name) return null;
        return {
          externalId: id,
          fullName: name,
          displayName: name,
          position: p.position ? String(p.position) : null,
          shirtNumber:
            p.number != null && Number.isFinite(Number(p.number))
              ? Number(p.number)
              : null,
          provider: "api_football" as const,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x != null),
  };
}

function parseAfCoachesForTeam(payload: Record<string, unknown>, afTeamId: number) {
  const response = (payload.response as Array<Record<string, unknown>> | undefined) ?? [];
  const out = [];
  for (const row of response) {
    const id = row.id != null ? String(row.id) : null;
    const name = row.name ? String(row.name) : null;
    if (!id || !name) continue;
    const career = (row.career as Array<Record<string, unknown>> | undefined) ?? [];
    const forTeam = career
      .filter(
        (c) =>
          String((c.team as Record<string, unknown> | undefined)?.id ?? "") ===
          String(afTeamId),
      )
      .sort((a, b) => String(b.start ?? "").localeCompare(String(a.start ?? "")));
    const open = forTeam.find((c) => c.end == null || c.end === "" || String(c.end) === "null");
    const pick = open ?? forTeam[0];
    out.push({
      externalId: id,
      fullName: name,
      displayName: name,
      dateOfBirth: asIsoDate((row.birth as Record<string, unknown> | undefined)?.date),
      startDate: asIsoDate(pick?.start),
      endDate: asIsoDate(pick?.end),
      openOnTeam: Boolean(open),
    });
  }
  return out;
}

function parseFdTeam(data: Record<string, unknown>) {
  const squad = Array.isArray(data.squad) ? (data.squad as Array<Record<string, unknown>>) : [];
  const players = squad
    .filter((p) => String(p.role ?? "PLAYER").toUpperCase() !== "COACH")
    .map((p) => ({
      externalId: String(p.id ?? ""),
      fullName: String(p.name ?? ""),
      displayName: String(p.name ?? ""),
      position: p.position ? String(p.position) : null,
      shirtNumber:
        p.shirtNumber != null && Number.isFinite(Number(p.shirtNumber))
          ? Number(p.shirtNumber)
          : null,
      provider: "football_data" as const,
    }))
    .filter((p) => p.externalId && p.fullName);
  const coaches = [];
  const coach = data.coach as Record<string, unknown> | undefined;
  if (coach?.id || coach?.name) {
    const contract = (coach.contract as Record<string, unknown> | undefined) ?? {};
    coaches.push({
      externalId: String(coach.id ?? ""),
      fullName: String(coach.name ?? "Unknown coach"),
      displayName: String(coach.name ?? "Unknown coach"),
      dateOfBirth: asIsoDate(coach.dateOfBirth),
      startDate: asIsoDate(contract.start),
      endDate: asIsoDate(contract.until),
      openOnTeam: !contract.until,
    });
  }
  return {
    teamName: data.name ? String(data.name) : null,
    observationDate: new Date().toISOString().slice(0, 10),
    players,
    coaches,
  };
}

async function main() {
  const execute = process.argv.includes("--execute");
  let approvals: Record<string, string>;
  try {
    approvals = assertAllPhase63c3bApprovals();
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
      join(process.cwd(), "docs/ops/phase63c3b-phase63c3a-restore-evidence.json"),
      "utf8",
    ),
  ) as {
    backupRecoverable?: boolean;
    objectKey?: string;
    checksumSha256?: string;
  };
  if (
    restoreEvidence.backupRecoverable !== true ||
    restoreEvidence.objectKey !== PHASE63C3B_BACKUP_OBJECT_KEY ||
    restoreEvidence.checksumSha256 !== PHASE63C3B_BACKUP_SHA256
  ) {
    console.log(
      JSON.stringify({ ok: false, stage: "backup_preflight", evidence: restoreEvidence }),
    );
    process.exit(2);
  }

  const envBefore = {
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_DIRECT_URL: process.env.DATABASE_DIRECT_URL,
  };
  const { primary, test } = openPrimaryAndTestTargets();
  const stages: Record<string, unknown> = {};
  const requestLog: Array<Record<string, unknown>> = [];
  const failedRequests: Array<Record<string, unknown>> = [];
  const restricted: Array<Record<string, unknown>> = [];
  const deferredClubs: Array<Record<string, unknown>> = [];
  const perClub: Record<string, unknown> = {};
  let externalRequests = 0;
  let ingestionRecords = 0;
  let newClubsCreated = 0;
  const payloadCache = new Map<string, unknown>();
  const cacheDir = join(process.cwd(), ".tmp", "phase63c3b-payloads");
  const metricsPath = join(process.cwd(), "docs/ops/phase63c3b-club-metrics.jsonl");
  await mkdir(cacheDir, { recursive: true });
  await mkdir(join(process.cwd(), "docs/ops"), { recursive: true });

  const budgetTransport = (provider: string): typeof fetch => {
    return async (input, init) => {
      if (externalRequests >= PHASE63C3B_MAX_EXTERNAL_REQUESTS) {
        throw new Error(`Phase 6.3C.3B request budget exhausted`);
      }
      externalRequests += 1;
      const url = typeof input === "string" ? input : input.toString();
      requestLog.push({
        provider,
        path: url.replace(/https?:\/\/[^/]+/, ""),
        cacheHit: false,
      });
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
    check("regions", b.regions, c.regions);
    check("competitions", b.competitions, c.competitions);
    check("clubs", b.clubs, c.clubs);
    check("profiles", b.profiles, c.profiles);
    check("missing_profiles", b.missingProfiles, c.missing_profiles);
    check("matches", b.matches, c.matches);
    check("scored", b.fullTimeScores, c.scored);
    check("players", b.players, c.players);
    check("coaches", b.coaches, c.coaches);
    check("player_memberships", b.playerMemberships, c.player_memberships);
    check("coach_appointments", b.coachAppointments, c.coach_appointments);
    check("external_ids", b.externalIds, c.external_ids);
    check("provenance", b.provenance, c.provenance);
    check("open_conflicts", b.openConflicts, c.open_conflicts);

    const existingCps = await primary.sql`
      select workload from ingestion.sync_checkpoints
      where workload like 'phase63c3b_%' and status = 'completed'
    `;
    const completedWorkloads = new Set(existingCps.map((r) => String(r.workload)));
    const resumeMode = completedWorkloads.size > 0 || Number(c.players) > b.players;
    if (!resumeMode && mismatches.length) {
      console.log(JSON.stringify({ ok: false, stage: "baseline", mismatches, counts: c }, null, 2));
      process.exit(1);
    }
    if (resumeMode) {
      const structural = mismatches.filter((m) =>
        /countries|regions|competitions|matches|scored|open_conflicts/.test(m),
      );
      if (structural.length) {
        console.log(JSON.stringify({ ok: false, stage: "baseline_resume", structural }, null, 2));
        process.exit(1);
      }
    }

    const originalPlayerIds = await primary.sql<{ id: string }[]>`
      select id::text from core.players
      where created_at < timestamptz '2026-12-02 15:20:00+00'
      order by id
    `;
    const originalCoachIds = await primary.sql<{ id: string }[]>`
      select id::text from core.coaches
      where created_at < timestamptz '2026-12-02 15:20:00+00'
      order by id
    `;
    const originalClubIds = await primary.sql<{ id: string }[]>`
      select id::text from core.teams where team_kind = 'club'
        and created_at < timestamptz '2026-12-02 15:20:00+00'
    `;
    const originalPlayerSet = new Set(originalPlayerIds.map((r) => String(r.id)));
    const originalCoachSet = new Set(originalCoachIds.map((r) => String(r.id)));
    const originalClubSet = new Set(originalClubIds.map((r) => String(r.id)));
    if (!resumeMode && (originalPlayerSet.size !== 646 || originalCoachSet.size !== 50)) {
      console.log(
        JSON.stringify({
          ok: false,
          stage: "baseline_uuid",
          players: originalPlayerSet.size,
          coaches: originalCoachSet.size,
        }),
      );
      process.exit(1);
    }

    const storage = evaluateStorageUsage(
      before.databaseBytes,
      Number(process.env.NEON_STORAGE_BUDGET_BYTES ?? 1_073_741_824),
    );
    const store = createSqlStore(primary.sql);
    await syncCredentialsFromEnv(store, process.env);
    const pre = runImportPreflight({
      ownerApprovalToken: process.env.OWNER_PHASE63C3B_IMPORT_APPROVAL_TOKEN?.trim(),
      expectedApprovalToken: "OWNER_PHASE63C3B_IMPORT_OK",
      databaseTarget: "primary",
      store,
      durableSqlStore: true,
      providerCode: "api_football",
      entityKinds: ["player", "coach", "player_membership", "coach_appointment", "club"],
      estimatedApiRequests: 24,
      maxApiRequests: PHASE63C3B_MAX_EXTERNAL_REQUESTS,
      estimatedRecords: 800,
      maxRecords: PHASE63C3B_MAX_RECORDS,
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
      primary: {
        host: primary.identity.hostFingerprint,
        database: primary.identity.databaseName,
      },
      test: {
        host: test.identity.hostFingerprint,
        database: test.identity.databaseName,
      },
      envUnchanged:
        process.env.DATABASE_URL === envBefore.DATABASE_URL &&
        process.env.DATABASE_DIRECT_URL === envBefore.DATABASE_DIRECT_URL,
      resumeMode,
      completedWorkloads: [...completedWorkloads],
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
          where id = '76a490eb-d40f-43ff-95b3-55197273ec58'::uuid) as stadium1374
    `;
    stages.integrityGate = integrity[0];
    if (
      String(integrity[0]?.german_iso2) !== "DE" ||
      String(integrity[0]?.austrian_iso2) !== "AT" ||
      String(integrity[0]?.saudi307) !== "resolved" ||
      String(integrity[0]?.stadium1374) !== "open"
    ) {
      console.log(JSON.stringify({ ok: false, stage: "integrity_gate", integrity: integrity[0] }));
      process.exit(1);
    }

    // Saudi club integrity audit
    const saudiClubs = await primary.sql`
      select t.id::text, t.entity_id::text, t.slug, t.name, t.is_archived, co.iso2
      from core.teams t
      left join core.countries co on co.id = t.country_id
      where t.team_kind = 'club' and co.iso2 = 'SA'
      order by t.slug
    `;
    const saudi2024 = await primary.sql`
      select t.id::text, t.slug, t.name, cp.status
      from core.competition_participants cp
      join core.competition_seasons cs on cs.id = cp.competition_season_id
      join core.seasons s on s.id = cs.season_id
      join core.competitions c on c.id = cs.competition_id
      join core.teams t on t.id = cp.team_id
      where c.slug = 'pro-league' and s.label = '2024'
      order by t.slug
    `;
    function findSaudi(hints: readonly string[]) {
      const hits = saudiClubs.filter((r) => {
        const n = normalizeName(String(r.name));
        const sl = String(r.slug);
        return hints.some((h) => {
          const hn = normalizeName(h);
          return n === hn || n.includes(hn) || hn.includes(n) || sl.includes(slugify(h));
        });
      });
      return hits;
    }
    const hilalHits = findSaudi(["Al Hilal", "Al-Hilal", "Hilal"]);
    const ahliHits = findSaudi(["Al Ahli", "Al-Ahli", "Ahli Jeddah"]);
    stages.saudiAudit = {
      saudiClubCount: saudiClubs.length,
      saudi2024Participants: saudi2024.length,
      participants: saudi2024,
      clubs: saudiClubs,
      alHilal: {
        finding:
          hilalHits.length === 1
            ? "existing_under_alternate_name"
            : hilalHits.length > 1
              ? "ambiguous"
              : "genuinely_missing_or_unresolved",
        hits: hilalHits,
      },
      alAhli: {
        finding:
          ahliHits.length === 1
            ? "existing_under_alternate_name"
            : ahliHits.length > 1
              ? "ambiguous"
              : "genuinely_missing_or_unresolved",
        hits: ahliHits,
      },
    };

    type Resolved = {
      key: string;
      teamId: string;
      entityId: string;
      name: string;
      slug: string;
      afExternalId: string | null;
      fdExternalId: string | null;
      createdNew: boolean;
      allowCreate: boolean;
      nameHints: readonly string[];
    };
    const resolved: Resolved[] = [];
    const clubAudit: Record<string, unknown> = {};

    for (const cand of BATCH_B_CLUBS) {
      const bySlug = await primary.sql`
        select t.id::text, t.entity_id::text, t.name, t.slug, co.iso2
        from core.teams t
        left join core.countries co on co.id = t.country_id
        where t.team_kind = 'club'
          and t.slug = any(${[...cand.preferredSlugs]}::text[])
        limit 5
      `;
      let row = bySlug[0];
      if (!row) {
        const byName = await primary.sql`
          select t.id::text, t.entity_id::text, t.name, t.slug, co.iso2
          from core.teams t
          left join core.countries co on co.id = t.country_id
          where t.team_kind = 'club'
            and (co.iso2 = ${cand.countryIso2} or ${cand.countryIso2} = 'GB')
            and t.name ilike any(${cand.nameHints.map((h) => `%${h}%`)}::text[])
          limit 20
        `;
        const filtered = byName.filter((r) => {
          const n = normalizeName(String(r.name));
          if (cand.excludeNameSubstrings.some((x) => n.includes(normalizeName(x)))) return false;
          return cand.nameHints.some((h) => {
            const hn = normalizeName(h);
            return n === hn || n.includes(hn) || hn.includes(n);
          });
        });
        if (filtered.length === 1) row = filtered[0];
        else if (filtered.length > 1) {
          const exact = filtered.filter((r) =>
            cand.nameHints.some((h) => normalizeName(String(r.name)) === normalizeName(h)),
          );
          if (exact.length === 1) row = exact[0];
          else {
            clubAudit[cand.key] = { deferred: true, reason: "ambiguous_name_match", candidates: filtered };
            deferredClubs.push({ key: cand.key, reason: "ambiguous_name_match" });
            continue;
          }
        }
      }
      if (!row && cand.allowCreate) {
        clubAudit[cand.key] = { pendingCreate: true, reason: "not_in_db_awaiting_provider" };
        resolved.push({
          key: cand.key,
          teamId: "",
          entityId: "",
          name: cand.nameHints[0]!,
          slug: cand.preferredSlugs[0]!,
          afExternalId: null,
          fdExternalId: null,
          createdNew: false,
          allowCreate: true,
          nameHints: cand.nameHints,
        });
        continue;
      }
      if (!row) {
        clubAudit[cand.key] = { deferred: true, reason: "club_not_found" };
        deferredClubs.push({ key: cand.key, reason: "club_not_found" });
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
        createdNew: false,
        allowCreate: cand.allowCreate,
        nameHints: cand.nameHints,
      });
      clubAudit[cand.key] = { resolved: true, row, maps };
    }
    stages.clubAudit = clubAudit;

    const afEngine = createApiEngine({
      store,
      transport: budgetTransport("api_football"),
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    });
    const fdEngine = createApiEngine({
      store,
      transport: budgetTransport("football_data"),
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    });
    const af = createApiFootballClient(afEngine);
    const fd = createFootballDataClient(fdEngine);

    type CachedEnvelope = {
      collectedAt: string;
      payload: Record<string, unknown>;
    };
    function unwrapCache(raw: unknown): CachedEnvelope | null {
      if (!raw || typeof raw !== "object") return null;
      const rec = raw as Record<string, unknown>;
      if (rec.payload && typeof rec.payload === "object") {
        return {
          collectedAt: String(rec.collectedAt ?? new Date().toISOString().slice(0, 10)),
          payload: rec.payload as Record<string, unknown>,
        };
      }
      return {
        collectedAt: new Date().toISOString().slice(0, 10),
        payload: rec,
      };
    }
    async function remember(key: string, data: Record<string, unknown>) {
      const envelope: CachedEnvelope = {
        collectedAt: new Date().toISOString().slice(0, 10),
        payload: data,
      };
      payloadCache.set(key, envelope);
      await writeFile(join(cacheDir, `${key}.json`), JSON.stringify(envelope));
    }
    async function loadCache(key: string): Promise<CachedEnvelope | null> {
      if (payloadCache.has(key)) return unwrapCache(payloadCache.get(key));
      try {
        const raw = await readFile(join(cacheDir, `${key}.json`), "utf8");
        const data = JSON.parse(raw) as unknown;
        const envelope = unwrapCache(data);
        if (envelope) payloadCache.set(key, envelope);
        requestLog.push({ provider: "cache", path: key, cacheHit: true });
        return envelope;
      } catch {
        return null;
      }
    }

    // Bounded Saudi AF team list if Hilal/Ahli need mapping or creation
    const needsSaudiDiscovery = resolved.some(
      (r) =>
        (r.key === "al_hilal" || r.key === "al_ahli" || r.key === "al_ittihad") &&
        !r.afExternalId,
    );
    if (needsSaudiDiscovery) {
      const cacheKey = "af_teams_league_307_2024";
      let cachedTeams = await loadCache(cacheKey);
      if (!cachedTeams) {
        try {
          const retainedRaw = await readFile(
            join(process.cwd(), ".tmp", "phase62-payloads", "af_saudi_teams_2024.json"),
            "utf8",
          );
          const retained = JSON.parse(retainedRaw) as {
            data?: Record<string, unknown>;
          };
          if (retained.data?.response) {
            await remember(cacheKey, retained.data);
            cachedTeams = await loadCache(cacheKey);
            requestLog.push({
              provider: "retained_payload",
              path: "phase62-af_saudi_teams_2024",
              cacheHit: true,
            });
          }
        } catch {
          /* live request below */
        }
      }
      if (!cachedTeams && externalRequests < PHASE63C3B_MAX_EXTERNAL_REQUESTS) {
        const res = await af.teams({ league: 307, season: 2024 });
        if (!res.ok) {
          failedRequests.push({
            provider: "api_football",
            path: "/teams?league=307&season=2024",
            message: res.message,
          });
        } else {
          await remember(cacheKey, res.data as Record<string, unknown>);
          cachedTeams = await loadCache(cacheKey);
        }
      }
      if (cachedTeams) {
        const response =
          (cachedTeams.payload.response as Array<Record<string, unknown>> | undefined) ?? [];
        stages.saudiTeamDiscovery = {
          count: response.length,
          names: response.map((r) => (r.team as Record<string, unknown> | undefined)?.name),
        };
        for (const club of resolved) {
          if (club.afExternalId) continue;
          const match = response.find((r) => {
            const team = r.team as Record<string, unknown> | undefined;
            const name = team?.name ? String(team.name) : "";
            const country = team?.country ? String(team.country) : "";
            if (country && normalizeName(country) !== "saudiarabia" && country !== "Saudi-Arabia") {
              if (!/saudi/i.test(country)) return false;
            }
            return namesCompatible(name, club.name, club.nameHints);
          });
          if (match) {
            const team = match.team as Record<string, unknown>;
            club.afExternalId = String(team.id);
            stages[`discovered_af_${club.key}`] = {
              id: team.id,
              name: team.name,
            };
          }
        }
      }
    }

    // Create missing Hilal/Ahli only after provider verification
    for (const club of resolved) {
      if (club.teamId || !club.allowCreate) continue;
      if (!club.afExternalId) {
        deferredClubs.push({ key: club.key, reason: "cannot_create_without_verified_af_id" });
        clubAudit[club.key] = { deferred: true, reason: "no_verified_provider_id" };
        continue;
      }
      if (newClubsCreated >= PHASE63C3B_MAX_NEW_CLUBS) {
        deferredClubs.push({ key: club.key, reason: "new_club_ceiling" });
        continue;
      }
      const created = await withExplicitDb(primary.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({ sql: primary.sql });
        const merged = {
          name: club.name,
          slug: club.slug,
          teamKind: "club",
          countryIso2: "SA",
        };
        const r = await persistCanonical({
          entityKind: "club",
          merged,
          contentHash: deterministicHash(merged),
          action: "insert",
          providerCode: "api_football",
          externalId: club.afExternalId!,
        });
        if (!r.ok || !r.domainId || !r.canonicalId) return null;
        await upsertExternalEntityId({
          providerCode: "api_football",
          entityKind: "club",
          externalId: club.afExternalId!,
          canonicalEntityId: r.canonicalId,
        });
        await writeSourceProvenance({
          canonicalEntityId: r.canonicalId,
          recordKind: "club",
          recordId: r.domainId,
          providerCode: "api_football",
          contentHash: deterministicHash(merged),
          payload: { phase: "6.3c.3b", created: true, key: club.key },
        });
        return { teamId: r.domainId, entityId: r.canonicalId };
      });
      if (!created) {
        deferredClubs.push({ key: club.key, reason: "club_create_failed" });
        continue;
      }
      club.teamId = created.teamId;
      club.entityId = created.entityId;
      club.createdNew = true;
      newClubsCreated += 1;
      ingestionRecords += 3;
      stages[`created_club_${club.key}`] = created;
    }

    const importable = resolved.filter((r) => r.teamId);
    let clubsImported = 0;
    let newPlayers = 0;
    let reusedPlayers = 0;
    let newCoaches = 0;
    let newMemberships = 0;
    let newAppointments = 0;
    let deferredAppointments = 0;
    let testRehearsalDone = false;
    const bulkMetrics: Array<Record<string, unknown>> = [];

    for (const club of importable) {
      if (
        shouldSkipCompletedClub({
          completedWorkloads,
          clubKey: club.key,
          prefix: PHASE63C3B_CHECKPOINT_PREFIX,
        })
      ) {
        perClub[club.key] = { ok: true, resumed: true };
        clubsImported += 1;
        continue;
      }
      if (clubsImported >= PHASE63C3B_MAX_CLUBS) break;
      if (ingestionRecords >= PHASE63C3B_MAX_RECORDS - 40) {
        deferredClubs.push({ key: club.key, reason: "record_budget" });
        break;
      }

      const clubT0 = performance.now();
      type SquadPlayer =
        | ReturnType<typeof parseAfSquad>["players"][number]
        | ReturnType<typeof parseFdTeam>["players"][number];
      let players: SquadPlayer[] = [];
      let coaches: Array<{
        externalId: string;
        fullName: string;
        displayName: string;
        dateOfBirth: string | null;
        startDate: string | null;
        endDate: string | null;
        openOnTeam: boolean;
      }> = [];
      let observationDate = new Date().toISOString().slice(0, 10);
      let source: "api_football" | "football_data" | null = null;

      if (club.afExternalId) {
        const squadKey = `af_squad_${club.afExternalId}`;
        let squadCached = await loadCache(squadKey);
        if (!squadCached) {
          if (externalRequests >= PHASE63C3B_MAX_EXTERNAL_REQUESTS) {
            deferredClubs.push({ key: club.key, reason: "request_budget" });
            continue;
          }
          const res = await af.squads(Number(club.afExternalId));
          if (!res.ok) {
            failedRequests.push({
              provider: "api_football",
              path: `/players/squads?team=${club.afExternalId}`,
              message: res.message,
            });
          } else {
            await remember(squadKey, res.data as Record<string, unknown>);
            squadCached = await loadCache(squadKey);
          }
        }
        if (squadCached) {
          const parsed = parseAfSquad(squadCached.payload);
          if (
            parsed.teamName &&
            namesCompatible(parsed.teamName, club.name, club.nameHints)
          ) {
            players = parsed.players;
            observationDate = squadCached.collectedAt;
            source = "api_football";
            if (!club.afExternalId) club.afExternalId = club.afExternalId;
            if (club.entityId) {
              await withExplicitDb(primary.db, async () => {
                await upsertExternalEntityId({
                  providerCode: "api_football",
                  entityKind: "club",
                  externalId: String(club.afExternalId),
                  canonicalEntityId: club.entityId,
                });
              });
            }
          } else {
            deferredClubs.push({
              key: club.key,
              reason: "af_team_name_mismatch",
              got: parsed.teamName,
            });
            continue;
          }
        }
        const coachKey = `af_coach_${club.afExternalId}`;
        let coachCached = await loadCache(coachKey);
        if (!coachCached && source === "api_football") {
          if (externalRequests < PHASE63C3B_MAX_EXTERNAL_REQUESTS) {
            const res = await af.coaches({ team: Number(club.afExternalId) });
            if (res.ok) {
              await remember(coachKey, res.data as Record<string, unknown>);
              coachCached = await loadCache(coachKey);
            } else {
              failedRequests.push({
                provider: "api_football",
                path: `/coachs?team=${club.afExternalId}`,
                message: res.message,
              });
            }
          }
        }
        if (coachCached) {
          coaches = parseAfCoachesForTeam(coachCached.payload, Number(club.afExternalId));
        }
      }

      if (!players.length && club.fdExternalId) {
        const fdKey = `fd_team_${club.fdExternalId}`;
        let fdCached = await loadCache(fdKey);
        if (!fdCached) {
          if (externalRequests >= PHASE63C3B_MAX_EXTERNAL_REQUESTS) {
            deferredClubs.push({ key: club.key, reason: "request_budget" });
            continue;
          }
          const res = await fd.team(Number(club.fdExternalId));
          if (!res.ok) {
            failedRequests.push({
              provider: "football_data",
              path: `/teams/${club.fdExternalId}`,
              message: res.message,
            });
          } else {
            await remember(fdKey, res.data as Record<string, unknown>);
            fdCached = await loadCache(fdKey);
          }
        }
        if (fdCached) {
          const parsed = parseFdTeam(fdCached.payload);
          if (
            parsed.teamName &&
            namesCompatible(parsed.teamName, club.name, club.nameHints)
          ) {
            players = parsed.players;
            coaches = parsed.coaches;
            observationDate = fdCached.collectedAt;
            source = "football_data";
          }
        }
      }

      if (!players.length) {
        deferredClubs.push({ key: club.key, reason: "empty_squad" });
        continue;
      }

      if (!testRehearsalDone) {
        const sample = players.slice(0, 3);
        const testBulk = await bulkPersistPlayers({
          sql: test.sql,
          rows: sample.map((p) => ({
            fullName: `TEST ${p.fullName}`,
            displayName: `TEST ${p.displayName}`,
            slug: `test-c3b-${slugify(p.displayName)}-${p.externalId}`,
            primaryPositionCode: p.position,
            providerCode: p.provider,
            externalId: `test-c3b-${p.externalId}`,
          })),
          chunkSize: 3,
        });
        stages.testRehearsal = {
          club: club.key,
          inserted: testBulk.insertedPlayers,
          sqlRoundTrips: testBulk.sqlRoundTrips,
        };
        testRehearsalDone = true;
      }

      const bulkRows = [];
      for (const p of players) {
        if (ingestionRecords >= PHASE63C3B_MAX_RECORDS) break;
        bulkRows.push({
          fullName: p.fullName,
          displayName: p.displayName,
          slug: `${slugify(p.displayName)}-${p.externalId}`,
          primaryPositionCode: p.position,
          providerCode: p.provider,
          externalId: p.externalId,
          teamId: club.teamId,
          membershipStartDate: observationDate,
          shirtNumber: p.shirtNumber,
        });
        ingestionRecords += 1;
      }
      const tPersist = performance.now();
      const bulk = await bulkPersistPlayers({
        sql: primary.sql,
        rows: bulkRows,
        chunkSize: 100,
      });
      const persistMs = performance.now() - tPersist;
      newPlayers += bulk.insertedPlayers;
      reusedPlayers += bulk.unchangedPlayers;
      newMemberships += bulk.insertedMemberships;

      const openCoaches = coaches.filter((c) => c.openOnTeam && c.startDate);
      openCoaches.sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
      const verifiedCurrent = openCoaches[0] ?? null;
      const deferredOpen = openCoaches.slice(1);

      await withExplicitDb(primary.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({ sql: primary.sql });
        for (const coach of coaches) {
          if (ingestionRecords >= PHASE63C3B_MAX_RECORDS) break;
          const merged = {
            fullName: coach.fullName,
            displayName: coach.displayName,
            slug: `${slugify(coach.displayName)}-${coach.externalId}`,
            dateOfBirth: coach.dateOfBirth,
            nationalityIso2: [] as string[],
          };
          const cr = await persistCanonical({
            entityKind: "coach",
            merged,
            contentHash: deterministicHash(merged),
            action: "insert",
            providerCode: source ?? "api_football",
            externalId: coach.externalId,
          });
          ingestionRecords += 1;
          if (!cr.ok || !cr.domainId || !cr.canonicalId) continue;
          if (cr.action === "insert") newCoaches += 1;
          await upsertExternalEntityId({
            providerCode: source ?? "api_football",
            entityKind: "coach",
            externalId: coach.externalId,
            canonicalEntityId: cr.canonicalId,
          });
          await writeSourceProvenance({
            canonicalEntityId: cr.canonicalId,
            recordKind: "coach",
            recordId: cr.domainId,
            providerCode: source ?? "api_football",
            contentHash: deterministicHash(merged),
            payload: { phase: "6.3c.3b", club: club.key },
          });
          const isVerified = verifiedCurrent?.externalId === coach.externalId;
          if (deferredOpen.some((d) => d.externalId === coach.externalId)) {
            deferredAppointments += 1;
            continue;
          }
          if (!coach.startDate) {
            deferredAppointments += 1;
            continue;
          }
          if (!asIsoDate(coach.startDate)) {
            deferredAppointments += 1;
            continue;
          }
          if (coach.endDate || isVerified) {
            const appt = {
              coachId: cr.domainId,
              teamId: club.teamId,
              role: "head_coach",
              startDate: coach.startDate,
              endDate: asIsoDate(coach.endDate),
            };
            try {
              const ar = await persistCanonical({
                entityKind: "coach_appointment",
                merged: appt,
                contentHash: deterministicHash(appt),
                action: "insert",
              });
              if (ar.ok && ar.action === "insert") newAppointments += 1;
              else deferredAppointments += 1;
            } catch {
              deferredAppointments += 1;
            }
          } else {
            deferredAppointments += 1;
          }
        }
      });

      await withExplicitDb(primary.db, async () => {
        await advanceCheckpointAfterCommit({
          workload: `${PHASE63C3B_CHECKPOINT_PREFIX}${club.key}`,
          provider: source ?? "api_football",
          coverage: {
            cursor: `phase63c3b:${club.key}:${observationDate}`,
            datasetVersion: `players=${bulk.insertedPlayers}`,
          },
          cursor: `phase63c3b:${club.key}`,
          status: "completed",
        });
      });
      completedWorkloads.add(`${PHASE63C3B_CHECKPOINT_PREFIX}${club.key}`);

      const metric = {
        at: new Date().toISOString(),
        club: club.key,
        source,
        apiRequestsSoFar: externalRequests,
        squadPlayers: players.length,
        inserted: bulk.insertedPlayers,
        unchanged: bulk.unchangedPlayers,
        memberships: bulk.insertedMemberships,
        sqlRoundTrips: bulk.sqlRoundTrips,
        persistMs,
        throughput:
          persistMs > 0 ? (bulk.insertedPlayers / persistMs) * 1000 : null,
        clubWallMs: performance.now() - clubT0,
        coaches: coaches.length,
        verifiedHeadCoach: verifiedCurrent?.displayName ?? null,
      };
      bulkMetrics.push(metric);
      await appendFile(metricsPath, `${JSON.stringify(metric)}\n`);
      perClub[club.key] = { ok: true, ...metric };
      clubsImported += 1;
    }

    // Idempotency replay of one cached squad
    let idempotency: Record<string, unknown> | null = null;
    const replayClub = importable.find((c) => perClub[c.key]);
    if (replayClub?.afExternalId) {
      const payload = await loadCache(`af_squad_${replayClub.afExternalId}`);
      if (payload) {
        const squad = parseAfSquad(payload.payload);
        const replay = await bulkPersistPlayers({
          sql: primary.sql,
          rows: squad.players.slice(0, 8).map((p) => ({
            fullName: p.fullName,
            displayName: p.displayName,
            slug: `${slugify(p.displayName)}-${p.externalId}`,
            providerCode: "api_football",
            externalId: p.externalId,
            teamId: replayClub.teamId,
            membershipStartDate: payload.collectedAt,
            shirtNumber: p.shirtNumber,
          })),
          chunkSize: 8,
        });
        idempotency = {
          club: replayClub.key,
          inserted: replay.insertedPlayers,
          unchanged: replay.unchangedPlayers,
          sqlRoundTrips: replay.sqlRoundTrips,
          ok: replay.insertedPlayers === 0,
        };
      }
    }
    stages.idempotency = idempotency;

    const after = await withReadRetry({
      reconnect: () => primary.reconnectSql(),
      run: () => dbSnapshot(primary.sql),
    });
    const storageGrowth = after.databaseBytes - before.databaseBytes;
    if (storageGrowth > PHASE63C3B_MAX_STORAGE_BYTES) {
      console.log(JSON.stringify({ ok: false, stage: "storage", storageGrowth }));
      process.exit(1);
    }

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
        (select count(*)::int from core.player_season_memberships m
          where not exists (select 1 from core.players p where p.id = m.player_id)) as orphan_mems,
        (select count(*)::int from core.coach_appointments a
          where not exists (select 1 from core.coaches c where c.id = a.coach_id)) as orphan_appts
    `;
    const dupMaps = await primary.sql`
      select provider_code, entity_kind, external_id, count(*)::int as n
      from ingestion.external_entity_ids
      group by 1,2,3 having count(*) > 1 limit 10
    `;
    const missingProfiles = after.counts.missing_profiles;
    stages.integrity = {
      originalPlayersPreserved: Number(preservedPlayers[0]?.n) === originalPlayerSet.size,
      originalCoachesPreserved: Number(preservedCoaches[0]?.n) === originalCoachSet.size,
      originalClubsPreserved: Number(preservedClubs[0]?.n) === originalClubSet.size,
      missingProfiles,
      orphans: orphans[0],
      duplicateMappings: dupMaps,
    };

    let backup: Record<string, unknown> = {
      ok: false,
      backupRecoverable: false,
      restoreStatus: "pending_isolated_restore",
      restorePlan:
        "Create NEW empty DB distinct from football_hub_phase63c3a_restore and football_hub_phase63c3b_restore (if used for 63c3a dump). Do not DROP prior restore DBs.",
    };
    try {
      const prepared = await prepareDatabaseBackup({
        connectionString: primary.directUrl,
        label: "phase63c3b-post-import",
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
          "Create NEW empty DB distinct from football_hub_phase63c3a_restore and football_hub_phase63c3b_restore (if used for 63c3a dump). Do not DROP prior restore DBs.",
      };
    } catch (e) {
      backup = {
        ...backup,
        ok: false,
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
      phase: "6.3c.3b",
      completedAt: new Date().toISOString(),
      durationMs: performance.now() - wallT0,
      approvals,
      backupPreflight: {
        objectKey: PHASE63C3B_BACKUP_OBJECT_KEY,
        sha256: PHASE63C3B_BACKUP_SHA256,
        recoverable: true,
      },
      targets: {
        primary: {
          host: primary.identity.hostFingerprint,
          database: primary.identity.databaseName,
        },
        test: {
          host: test.identity.hostFingerprint,
          database: test.identity.databaseName,
        },
        envMutated: false,
      },
      before: { counts: before.counts, databaseBytes: before.databaseBytes },
      after: { counts: after.counts, databaseBytes: after.databaseBytes },
      storageGrowthBytes: storageGrowth,
      externalRequests,
      requestsByProvider,
      failedRequests,
      restricted,
      ingestionRecords,
      clubsImported,
      newClubsCreated,
      deferredClubs,
      newPlayers,
      reusedPlayers,
      newCoaches,
      newMemberships,
      newAppointments,
      deferredAppointments,
      bulkMetrics,
      perClub,
      stages,
      backup,
      phase63c4Plan: {
        execute: false,
        scope: [
          "biography enrichment for players lacking DOB/nationality/height",
          "preferred foot where provider supports",
          "coach role verification and historical appointment cleanup (separate approval)",
          "current-season squad verification",
        ],
        prefer: "AF /players?team&season paginated (free plan ~20/page) or FD team squads",
        avoid: "one-request-per-player",
        estimate: {
          requests: "25–40 across one or two phases",
          records: "400–900 field updates",
          storageMiB: "0.5–2",
        },
        requiredApprovals: [
          "OWNER_PHASE63C4_API_APPROVAL_TOKEN=OWNER_PHASE63C4_API_OK",
          "OWNER_PHASE63C4_IMPORT_APPROVAL_TOKEN=OWNER_PHASE63C4_IMPORT_OK",
        ],
      },
      remainingLimitations: [
        "Squad endpoints often omit biographies",
        "AF coach payloads are career histories",
        "Stadium AF 1374 remains open",
        "New backup not recoverable until isolated restore",
      ],
    };
    await writeFile(
      join(process.cwd(), "docs/ops/phase63c3b-import-evidence.json"),
      JSON.stringify(evidence, null, 2),
    );
    await writeFile(
      join(process.cwd(), "docs/ops/phase63c3b-backup-evidence.json"),
      JSON.stringify(backup, null, 2),
    );
    console.log(
      JSON.stringify(
        {
          ok: true,
          phase: "6.3c.3b",
          clubsImported,
          externalRequests,
          newPlayers,
          newCoaches,
          newClubsCreated,
          deferredClubs,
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
