/**
 * Phase 6.3C.3A — Batch A featured club squad expansion (max 12 clubs).
 *
 * Approvals:
 *   OWNER_PHASE63C3_API_APPROVAL_TOKEN=OWNER_PHASE63C3_API_OK
 *   OWNER_PHASE63C3_IMPORT_APPROVAL_TOKEN=OWNER_PHASE63C3_IMPORT_OK
 *   OWNER_BACKUP_DUMP_APPROVAL=YES
 *   OWNER_BACKUP_UPLOAD_APPROVAL=YES
 *
 * Budgets: 30 requests / 2500 records / 8 MiB / 12 clubs.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createApiEngine,
  syncCredentialsFromEnv,
  createSqlStore,
} from "../src/lib/api-management";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";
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
import { assertAllPhase63c3aApprovals } from "./phase63c3a/approvals";
import {
  BATCH_A_CLUBS,
  BATCH_B_CLUBS,
  EXPECTED_BASELINE,
  PHASE63C3A_BACKUP_OBJECT_KEY,
  PHASE63C3A_BACKUP_SHA256,
  PHASE63C3A_MAX_CLUBS,
  PHASE63C3A_MAX_EXTERNAL_REQUESTS,
  PHASE63C3A_MAX_RECORDS,
  PHASE63C3A_MAX_STORAGE_BYTES,
  PHASE63C3A_RESERVED_DISCOVERY,
} from "./phase63c3a/scope";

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
  const observationDate = new Date().toISOString().slice(0, 10);
  return {
    teamName: team.name ? String(team.name) : null,
    observationDate,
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
        };
      })
      .filter((x): x is NonNullable<typeof x> => x != null),
  };
}

type CoachParsed = {
  externalId: string;
  fullName: string;
  displayName: string;
  dateOfBirth: string | null;
  nationalityRaw: string | null;
  startDate: string | null;
  endDate: string | null;
  openOnTeam: boolean;
};

function parseAfCoachesForTeam(
  payload: Record<string, unknown>,
  afTeamId: number,
): CoachParsed[] {
  const response = (payload.response as Array<Record<string, unknown>> | undefined) ?? [];
  const out: CoachParsed[] = [];
  for (const row of response) {
    const id = row.id != null ? String(row.id) : null;
    const name = row.name ? String(row.name) : null;
    if (!id || !name) continue;
    const birth = (row.birth as Record<string, unknown> | undefined) ?? {};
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
      dateOfBirth: birth.date ? String(birth.date).slice(0, 10) : null,
      nationalityRaw: row.nationality ? String(row.nationality) : null,
      startDate: pick?.start ? String(pick.start).slice(0, 10) : null,
      endDate: pick?.end ? String(pick.end).slice(0, 10) : null,
      openOnTeam: Boolean(open),
    });
  }
  return out;
}

async function main() {
  const execute = process.argv.includes("--execute");
  let approvals: Record<string, string>;
  try {
    approvals = assertAllPhase63c3aApprovals();
  } catch (e) {
    console.log(e instanceof Error ? e.message : e);
    process.exit(2);
  }
  if (!execute) {
    console.log(
      JSON.stringify({
        ok: false,
        message: "Approvals present. Pass --execute to run Phase 6.3C.3A.",
        approvals,
      }),
    );
    process.exit(2);
  }

  const wallT0 = performance.now();
  const timing = {
    apiWaitMs: 0,
    normalizeMs: 0,
    identityMs: 0,
    persistMs: 0,
  };
  const tools = checkPgTools(18);
  const restoreEvidence = JSON.parse(
    await readFile(
      join(process.cwd(), "docs/ops/phase63c3a-phase63c2-restore-evidence.json"),
      "utf8",
    ),
  ) as {
    backupRecoverable?: boolean;
    objectKey?: string;
    checksumSha256?: string;
  };
  if (
    restoreEvidence.backupRecoverable !== true ||
    restoreEvidence.objectKey !== PHASE63C3A_BACKUP_OBJECT_KEY ||
    restoreEvidence.checksumSha256 !== PHASE63C3A_BACKUP_SHA256
  ) {
    console.log(
      JSON.stringify({
        ok: false,
        stage: "backup_preflight",
        message: "phase63c2 dump must be restore-verified first",
        expected: {
          objectKey: PHASE63C3A_BACKUP_OBJECT_KEY,
          sha256: PHASE63C3A_BACKUP_SHA256,
        },
        evidence: restoreEvidence,
      }),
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
  const payloadCache = new Map<string, unknown>();
  const cacheDir = join(process.cwd(), ".tmp", "phase63c3a-payloads");
  await mkdir(cacheDir, { recursive: true });

  const budgetTransport = (provider: string): typeof fetch => {
    return async (input, init) => {
      if (externalRequests >= PHASE63C3A_MAX_EXTERNAL_REQUESTS) {
        throw new Error(
          `Phase 6.3C.3A external request budget exhausted (${PHASE63C3A_MAX_EXTERNAL_REQUESTS})`,
        );
      }
      externalRequests += 1;
      const url = typeof input === "string" ? input : input.toString();
      requestLog.push({
        provider,
        path: url.replace(/https?:\/\/[^/]+/, ""),
        cacheHit: false,
      });
      const t0 = performance.now();
      try {
        return await fetch(input, init);
      } finally {
        timing.apiWaitMs += performance.now() - t0;
      }
    };
  };

  try {
    const before = await dbSnapshot(primary.sql);
    const b = EXPECTED_BASELINE;
    const c = before.counts;
    const mismatches: string[] = [];
    const check = (k: string, expected: number, actual?: number) => {
      if (actual !== expected) mismatches.push(`${k}: expected ${expected} got ${actual}`);
    };
    check("countries", b.countries, c.countries);
    check("regions", b.regions, c.regions);
    check("competitions", b.competitions, c.competitions);
    check("active_competitions", b.activeCompetitions, c.active_competitions);
    check("competition_seasons", b.competitionSeasons, c.competition_seasons);
    check("clubs", b.clubs, c.clubs);
    check("profiles", b.profiles, c.profiles);
    check("missing_profiles", b.missingProfiles, c.missing_profiles);
    check("stadiums", b.stadiums, c.stadiums);
    check("participants", b.participants, c.participants);
    check("matches", b.matches, c.matches);
    check("scored", b.fullTimeScores, c.scored);
    check("players", b.players, c.players);
    check("coaches", b.coaches, c.coaches);
    check("player_positions", b.playerPositions, c.player_positions);
    check("player_memberships", b.playerMemberships, c.player_memberships);
    check("coach_appointments", b.coachAppointments, c.coach_appointments);
    check("player_nationalities", b.playerNationalities, c.player_nationalities);
    check("coach_nationalities", b.coachNationalities, c.coach_nationalities);
    check("external_ids", b.externalIds, c.external_ids);
    check("provenance", b.provenance, c.provenance);
    check("open_conflicts", b.openConflicts, c.open_conflicts);
    check("resolved_conflicts", b.resolvedConflicts, c.resolved_conflicts);
    const resumeFromPartial =
      Number(c.players) > b.players || Number(c.coaches) > b.coaches;
    if (!resumeFromPartial && Math.abs(before.databaseBytes - b.databaseBytes) > 1_048_576) {
      mismatches.push(
        `databaseBytes: expected ~${b.databaseBytes} got ${before.databaseBytes}`,
      );
    }
    if (resumeFromPartial) {
      // Structural invariants that must not change even on resume
      const structural = mismatches.filter((m) =>
        /countries|regions|competitions|clubs|profiles|missing_profiles|stadiums|participants|matches|scored|open_conflicts|resolved_conflicts/.test(
          m,
        ),
      );
      if (structural.length) {
        console.log(
          JSON.stringify({
            ok: false,
            stage: "baseline_resume_structural",
            mismatches: structural,
            counts: c,
          }, null, 2),
        );
        process.exit(1);
      }
      mismatches.length = 0;
    }
    if (mismatches.length) {
      console.log(
        JSON.stringify({ ok: false, stage: "baseline", mismatches, counts: c }, null, 2),
      );
      process.exit(1);
    }

    const originalPlayerIds = await primary.sql<{ id: string }[]>`
      select id::text from core.players
      where created_at < timestamptz '2026-12-02 14:58:00+00'
      order by id
    `;
    const originalCoachIds = await primary.sql<{ id: string }[]>`
      select id::text from core.coaches
      where created_at < timestamptz '2026-12-02 14:58:00+00'
      order by id
    `;
    const originalPlayerSet = new Set(originalPlayerIds.map((r) => String(r.id)));
    const originalCoachSet = new Set(originalCoachIds.map((r) => String(r.id)));
    const resumeMode = c.players !== b.players;
    stages.resumeMode = resumeMode;
    if (!resumeMode && (originalPlayerSet.size !== 259 || originalCoachSet.size !== 17)) {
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
    if (resumeMode) {
      const existingCps = await primary.sql`
        select workload from ingestion.sync_checkpoints
        where workload like 'phase63c3a_%' and status = 'completed'
      `;
      stages.resumeCheckpoints = existingCps.map((r) => String(r.workload));
    }

    const storage = evaluateStorageUsage(
      before.databaseBytes,
      Number(process.env.NEON_STORAGE_BUDGET_BYTES ?? 1_073_741_824),
    );
    const store = createSqlStore(primary.sql);
    await syncCredentialsFromEnv(store, process.env);
    const pre = runImportPreflight({
      ownerApprovalToken: process.env.OWNER_PHASE63C3_IMPORT_APPROVAL_TOKEN?.trim(),
      expectedApprovalToken: "OWNER_PHASE63C3_IMPORT_OK",
      databaseTarget: "primary",
      store,
      durableSqlStore: true,
      providerCode: "api_football",
      entityKinds: ["player", "coach", "player_membership", "coach_appointment"],
      estimatedApiRequests: 28,
      maxApiRequests: PHASE63C3A_MAX_EXTERNAL_REQUESTS,
      estimatedRecords: 800,
      maxRecords: PHASE63C3A_MAX_RECORDS,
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
      approvals,
    };
    if (!pre.ok) {
      console.log(JSON.stringify({ ok: false, stage: "preflight", stages }, null, 2));
      process.exit(2);
    }

    // Integrity preservation gate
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
      console.log(
        JSON.stringify({ ok: false, stage: "integrity_gate", integrity: integrity[0] }, null, 2),
      );
      process.exit(1);
    }

    // Stage B — audit candidate clubs
    type Resolved = {
      key: string;
      teamId: string;
      entityId: string;
      name: string;
      slug: string;
      countryIso2: string | null;
      afExternalId: string | null;
      fdExternalId: string | null;
      existingMemberships: number;
      afTeamIdHint: number;
    };
    const resolved: Resolved[] = [];
    const clubAudit: Record<string, unknown> = {};

    for (const cand of BATCH_A_CLUBS) {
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
            and t.name ilike any(${cand.nameHints.map((h) => `%${h}%`)}::text[])
          limit 20
        `;
        const filtered = byName.filter((r) => {
          const n = normalizeName(String(r.name));
          if (cand.excludeNameSubstrings.some((x) => n.includes(normalizeName(x)))) {
            return false;
          }
          return cand.nameHints.some((h) => {
            const hn = normalizeName(h);
            return n === hn || n.includes(hn) || hn.includes(n);
          });
        });
        if (filtered.length === 1) row = filtered[0];
        else if (filtered.length > 1) {
          // Prefer exact preferred-slug-like or strongest hint equality
          const exact = filtered.filter((r) =>
            cand.nameHints.some((h) => normalizeName(String(r.name)) === normalizeName(h)),
          );
          if (exact.length === 1) row = exact[0];
          else {
            clubAudit[cand.key] = {
              deferred: true,
              reason: "ambiguous_name_match",
              candidates: filtered,
            };
            deferredClubs.push({ key: cand.key, reason: "ambiguous_name_match" });
            continue;
          }
        }
      }
      if (!row) {
        clubAudit[cand.key] = { deferred: true, reason: "club_not_found" };
        deferredClubs.push({ key: cand.key, reason: "club_not_found" });
        continue;
      }
      if (String(row.iso2) && String(row.iso2) !== cand.countryIso2) {
        // Soft warn — GB/UK variants ok for England clubs
        if (!(cand.countryIso2 === "GB" && ["GB", "EN"].includes(String(row.iso2)))) {
          clubAudit[cand.key] = {
            deferred: true,
            reason: "country_mismatch",
            got: row.iso2,
            expected: cand.countryIso2,
            club: row,
          };
          deferredClubs.push({ key: cand.key, reason: "country_mismatch" });
          continue;
        }
      }
      const maps = await primary.sql`
        select provider_code, external_id
        from ingestion.external_entity_ids
        where canonical_entity_id = ${String(row.entity_id)}::uuid
          and entity_kind = 'club'
      `;
      const af = maps.find((m) => String(m.provider_code) === "api_football");
      const fd = maps.find((m) => String(m.provider_code) === "football_data");
      const mems = await primary.sql`
        select count(*)::int as n from core.player_season_memberships
        where team_id = ${String(row.id)}::uuid
      `;
      const profile = await primary.sql`
        select 1 from core.club_profiles where team_id = ${String(row.id)}::uuid limit 1
      `;
      const entry: Resolved = {
        key: cand.key,
        teamId: String(row.id),
        entityId: String(row.entity_id),
        name: String(row.name),
        slug: String(row.slug),
        countryIso2: row.iso2 ? String(row.iso2) : null,
        afExternalId: af ? String(af.external_id) : null,
        fdExternalId: fd ? String(fd.external_id) : null,
        existingMemberships: Number(mems[0]?.n ?? 0),
        afTeamIdHint: cand.afTeamIdHint,
      };
      resolved.push(entry);
      clubAudit[cand.key] = {
        resolved: true,
        ...entry,
        hasProfile: Boolean(profile[0]),
        mappings: maps,
      };
    }
    stages.clubAudit = clubAudit;
    stages.resolvedCount = resolved.length;

    // Batch B stored audit only (no live requests)
    const batchBAudit: Record<string, unknown> = {};
    for (const cand of BATCH_B_CLUBS) {
      const bySlug = await primary.sql`
        select t.id::text, t.name, t.slug, co.iso2
        from core.teams t
        left join core.countries co on co.id = t.country_id
        where t.team_kind = 'club'
          and t.slug = any(${[...cand.preferredSlugs]}::text[])
        limit 3
      `;
      let maps: unknown[] = [];
      if (bySlug[0]) {
        const ent = await primary.sql`
          select entity_id::text from core.teams where id = ${String(bySlug[0].id)}::uuid
        `;
        const mapRows = await primary.sql`
          select provider_code, external_id from ingestion.external_entity_ids
          where canonical_entity_id = ${String(ent[0]?.entity_id)}::uuid
            and entity_kind = 'club'
        `;
        maps = [...mapRows];
      }
      batchBAudit[cand.key] = {
        found: Boolean(bySlug[0]),
        club: bySlug[0] ?? null,
        mappings: maps,
        liveRequests: 0,
        note: "Batch B audit only — no live discovery/import",
      };
    }
    stages.batchBPlan = {
      clubs: batchBAudit,
      estimatedRequests: "20–30 (10 clubs × squads+coaches; may need multi-phase if discovery needed)",
      estimatedRecords: "400–900",
      estimatedStorageMiB: "1–4",
      requiredApprovals: [
        "OWNER_PHASE63C3B_API_APPROVAL_TOKEN=OWNER_PHASE63C3B_API_OK",
        "OWNER_PHASE63C3B_IMPORT_APPROVAL_TOKEN=OWNER_PHASE63C3B_IMPORT_OK",
      ],
      note: "Propose dedicated Batch B tokens; do not reuse 63C3A tokens",
    };

    const engine = createApiEngine({
      store,
      transport: budgetTransport("api_football"),
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    });
    const af = createApiFootballClient(engine);

    async function remember(key: string, data: unknown) {
      payloadCache.set(key, data);
      await writeFile(join(cacheDir, `${key}.json`), JSON.stringify(data));
    }
    async function loadCache(key: string): Promise<Record<string, unknown> | null> {
      if (payloadCache.has(key)) return payloadCache.get(key) as Record<string, unknown>;
      try {
        const raw = await readFile(join(cacheDir, `${key}.json`), "utf8");
        const data = JSON.parse(raw) as Record<string, unknown>;
        payloadCache.set(key, data);
        requestLog.push({ provider: "api_football", path: key, cacheHit: true });
        return data;
      } catch {
        return null;
      }
    }

    let clubsImported = 0;
    let newPlayers = 0;
    let reusedPlayers = 0;
    let newCoaches = 0;
    let newMemberships = 0;
    let newAppointments = 0;
    let deferredAppointments = 0;
    const verifiedHeadCoaches: Array<Record<string, unknown>> = [];
    const bulkMetrics: Array<Record<string, unknown>> = [];
    let testRehearsalDone = false;

    const completedWorkloads = new Set<string>(
      ((stages.resumeCheckpoints as string[] | undefined) ?? []).map(String),
    );

    for (const club of resolved) {
      if (completedWorkloads.has(`phase63c3a_${club.key}`)) {
        perClub[club.key] = {
          ok: true,
          resumed: true,
          note: "checkpoint already completed — skipped re-import",
        };
        clubsImported += 1;
        continue;
      }
      if (clubsImported >= PHASE63C3A_MAX_CLUBS) break;
      if (ingestionRecords >= PHASE63C3A_MAX_RECORDS - 50) {
        deferredClubs.push({ key: club.key, reason: "record_budget" });
        break;
      }
      // Need 2 requests for squad+coach; keep discovery reserve until late
      const remaining = PHASE63C3A_MAX_EXTERNAL_REQUESTS - externalRequests;
      const clubsLeft = Math.min(
        PHASE63C3A_MAX_CLUBS - clubsImported,
        resolved.length - clubsImported,
      );
      const reserve =
        clubsLeft > 1 ? Math.min(PHASE63C3A_RESERVED_DISCOVERY, remaining - 2) : 0;
      if (remaining - Math.max(0, reserve) < 2 && !payloadCache.has(`af_squad_${club.afExternalId ?? club.afTeamIdHint}`)) {
        deferredClubs.push({ key: club.key, reason: "request_budget" });
        continue;
      }

      const cand = BATCH_A_CLUBS.find((c) => c.key === club.key)!;
      const afTeamId = club.afExternalId
        ? Number(club.afExternalId)
        : club.afTeamIdHint;

      const squadKey = `af_squad_${afTeamId}`;
      let squadPayload = await loadCache(squadKey);
      if (!squadPayload) {
        const t0 = performance.now();
        const res = await af.squads(afTeamId);
        timing.apiWaitMs += 0; // counted in transport
        void t0;
        if (!res.ok) {
          failedRequests.push({
            provider: "api_football",
            path: `/players/squads?team=${afTeamId}`,
            message: res.message,
            club: club.key,
          });
          if (/plan|subscription|not available|permission/i.test(res.message)) {
            restricted.push({ operation: "squads", club: club.key, message: res.message });
          }
          deferredClubs.push({ key: club.key, reason: "squad_request_failed" });
          perClub[club.key] = { ok: false, squadError: res.message };
          continue;
        }
        squadPayload = res.data as Record<string, unknown>;
        await remember(squadKey, squadPayload);
      }

      const n0 = performance.now();
      const squad = parseAfSquad(squadPayload);
      timing.normalizeMs += performance.now() - n0;
      if (
        !squad.teamName ||
        !namesCompatible(squad.teamName, club.name, cand.nameHints)
      ) {
        deferredClubs.push({
          key: club.key,
          reason: "af_team_name_mismatch",
          expected: club.name,
          got: squad.teamName,
          afTeamId,
        });
        perClub[club.key] = {
          ok: false,
          reason: "af_team_name_mismatch",
          got: squad.teamName,
        };
        continue;
      }

      // Persist AF mapping if newly verified
      if (!club.afExternalId) {
        await withExplicitDb(primary.db, async () => {
          const map = await upsertExternalEntityId({
            providerCode: "api_football",
            entityKind: "club",
            externalId: String(afTeamId),
            canonicalEntityId: club.entityId,
          });
          stages[`af_mapping_${club.key}`] = { status: map.status, afTeamId };
          if (map.status === "conflicting_mapping") {
            deferredClubs.push({ key: club.key, reason: "af_mapping_conflict" });
          }
        });
        club.afExternalId = String(afTeamId);
      }

      const coachKey = `af_coach_${afTeamId}`;
      let coachPayload = await loadCache(coachKey);
      if (!coachPayload) {
        if (externalRequests >= PHASE63C3A_MAX_EXTERNAL_REQUESTS) {
          deferredClubs.push({ key: club.key, reason: "request_budget_coaches" });
          // Still persist players without coaches
        } else {
          const res = await af.coaches({ team: afTeamId });
          if (!res.ok) {
            failedRequests.push({
              provider: "api_football",
              path: `/coachs?team=${afTeamId}`,
              message: res.message,
              club: club.key,
            });
          } else {
            coachPayload = res.data as Record<string, unknown>;
            await remember(coachKey, coachPayload);
          }
        }
      }
      const coaches = coachPayload
        ? parseAfCoachesForTeam(coachPayload, afTeamId)
        : [];

      // TEST rehearsal once
      if (!testRehearsalDone && squad.players.length) {
        const sample = squad.players.slice(0, 5);
        const testBulk = await bulkPersistPlayers({
          sql: test.sql,
          rows: sample.map((p) => ({
            fullName: `TEST ${p.fullName}`,
            displayName: `TEST ${p.displayName}`,
            slug: `test-c3a-${slugify(p.displayName)}-${p.externalId}`,
            primaryPositionCode: p.position,
            providerCode: "api_football",
            externalId: `test-c3a-${p.externalId}`,
            shirtNumber: p.shirtNumber,
          })),
          chunkSize: 5,
        });
        const replay = await bulkPersistPlayers({
          sql: test.sql,
          rows: sample.map((p) => ({
            fullName: `TEST ${p.fullName}`,
            displayName: `TEST ${p.displayName}`,
            slug: `test-c3a-${slugify(p.displayName)}-${p.externalId}`,
            primaryPositionCode: p.position,
            providerCode: "api_football",
            externalId: `test-c3a-${p.externalId}`,
          })),
          chunkSize: 5,
        });
        stages.testRehearsal = {
          club: club.key,
          inserted: testBulk.insertedPlayers,
          sqlRoundTrips: testBulk.sqlRoundTrips,
          replayUnchanged: replay.unchangedPlayers,
          replayInserted: replay.insertedPlayers,
        };
        testRehearsalDone = true;
      }

      // Production bulk players
      const bulkRows = [];
      for (const p of squad.players) {
        if (ingestionRecords >= PHASE63C3A_MAX_RECORDS) break;
        bulkRows.push({
          fullName: p.fullName,
          displayName: p.displayName,
          slug: `${slugify(p.displayName)}-${p.externalId}`,
          primaryPositionCode: p.position,
          providerCode: "api_football" as const,
          externalId: p.externalId,
          teamId: club.teamId,
          membershipStartDate: squad.observationDate,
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
      timing.persistMs += performance.now() - tPersist;
      newPlayers += bulk.insertedPlayers;
      reusedPlayers += bulk.unchangedPlayers;
      newMemberships += bulk.insertedMemberships;
      bulkMetrics.push({
        club: club.key,
        path: "bulkPersistPlayers",
        inserted: bulk.insertedPlayers,
        unchanged: bulk.unchangedPlayers,
        memberships: bulk.insertedMemberships,
        sqlRoundTrips: bulk.sqlRoundTrips,
        elapsedMs: bulk.elapsedMs,
        throughput:
          bulk.elapsedMs > 0
            ? (bulk.insertedPlayers / bulk.elapsedMs) * 1000
            : null,
        deferred: bulk.deferred,
      });

      // Coaches — classify carefully
      const openCoaches = coaches.filter((c) => c.openOnTeam && c.startDate);
      openCoaches.sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
      const verifiedCurrent = openCoaches[0] ?? null;
      const deferredOpen = openCoaches.slice(1);

      await withExplicitDb(primary.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({
          sql: primary.sql,
        });
        for (const coach of coaches) {
          if (ingestionRecords >= PHASE63C3A_MAX_RECORDS) break;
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
          });
          ingestionRecords += 1;
          if (!cr.ok || !cr.domainId || !cr.canonicalId) continue;
          if (cr.action === "insert") newCoaches += 1;
          await upsertExternalEntityId({
            providerCode: "api_football",
            entityKind: "coach",
            externalId: coach.externalId,
            canonicalEntityId: cr.canonicalId,
          });
          await writeSourceProvenance({
            canonicalEntityId: cr.canonicalId,
            recordKind: "coach",
            recordId: cr.domainId,
            providerCode: "api_football",
            contentHash: deterministicHash(merged),
            payload: { phase: "6.3c.3a", club: club.key, externalId: coach.externalId },
          });

          const isVerifiedCurrent =
            verifiedCurrent && coach.externalId === verifiedCurrent.externalId;
          const isDeferredOpen = deferredOpen.some(
            (d) => d.externalId === coach.externalId,
          );
          if (isDeferredOpen) {
            deferredAppointments += 1;
            perClub[`deferred_appt_${club.key}_${coach.externalId}`] =
              "multiple_open_career_entries";
            continue;
          }
          if (!coach.startDate) {
            deferredAppointments += 1;
            continue;
          }
          // Historical closed appointment OR single verified open head_coach
          if (coach.endDate || isVerifiedCurrent) {
            const appt = {
              coachId: cr.domainId,
              teamId: club.teamId,
              role: "head_coach",
              startDate: coach.startDate,
              endDate: coach.endDate,
            };
            const ar = await persistCanonical({
              entityKind: "coach_appointment",
              merged: appt,
              contentHash: deterministicHash(appt),
              action: "insert",
            });
            if (ar.ok && ar.action === "insert") newAppointments += 1;
            if (isVerifiedCurrent) {
              verifiedHeadCoaches.push({
                club: club.key,
                coach: coach.displayName,
                startDate: coach.startDate,
                externalId: coach.externalId,
              });
            }
          } else {
            deferredAppointments += 1;
          }
        }
      });

      await withExplicitDb(primary.db, async () => {
        await advanceCheckpointAfterCommit({
          workload: `phase63c3a_${club.key}`,
          provider: "api_football",
          coverage: {
            cursor: `phase63c3a:${club.key}:${squad.observationDate}`,
            datasetVersion: `players=${bulk.insertedPlayers};coaches=${coaches.length}`,
          },
          cursor: `phase63c3a:${club.key}`,
          status: "completed",
        });
      });

      perClub[club.key] = {
        ok: true,
        afTeamId,
        observationDate: squad.observationDate,
        playersInSquad: squad.players.length,
        playersInserted: bulk.insertedPlayers,
        playersReused: bulk.unchangedPlayers,
        memberships: bulk.insertedMemberships,
        coachesInPayload: coaches.length,
        verifiedHeadCoach: verifiedCurrent?.displayName ?? null,
        deferredOpenCoaches: deferredOpen.map((c) => c.displayName),
      };
      clubsImported += 1;
    }

    // Idempotency replay — first imported club cache
    let idempotency: Record<string, unknown> | null = null;
    const firstOk = Object.entries(perClub).find(
      ([, v]) => (v as { ok?: boolean })?.ok === true,
    );
    if (firstOk) {
      const clubKey = firstOk[0];
      const club = resolved.find((r) => r.key === clubKey);
      const afId = club?.afExternalId;
      if (club && afId) {
        const payload = await loadCache(`af_squad_${afId}`);
        if (payload) {
          const squad = parseAfSquad(payload);
          const beforeP = (await dbSnapshot(primary.sql)).counts.players;
          const replayRows = squad.players.slice(0, 10).map((p) => ({
            fullName: p.fullName,
            displayName: p.displayName,
            slug: `${slugify(p.displayName)}-${p.externalId}`,
            primaryPositionCode: p.position,
            providerCode: "api_football" as const,
            externalId: p.externalId,
            teamId: club.teamId,
            membershipStartDate: squad.observationDate,
            shirtNumber: p.shirtNumber,
          }));
          const replay = await bulkPersistPlayers({
            sql: primary.sql,
            rows: replayRows,
            chunkSize: 10,
          });
          const afterP = (await dbSnapshot(primary.sql)).counts.players;
          idempotency = {
            club: clubKey,
            playersBefore: beforeP,
            playersAfter: afterP,
            inserted: replay.insertedPlayers,
            unchanged: replay.unchangedPlayers,
            sqlRoundTrips: replay.sqlRoundTrips,
            ok: afterP === beforeP && replay.insertedPlayers === 0,
          };
        }
      }
    }
    stages.idempotency = idempotency;

    const openAppts = await primary.sql`
      select t.slug as club_slug, count(*)::int as open_count
      from core.coach_appointments a
      join core.teams t on t.id = a.team_id
      where a.end_date is null and a.role = 'head_coach'
      group by t.slug
      having count(*) > 1
      order by t.slug
    `;
    stages.coachAppointmentAudit = {
      multiOpenHeadCoachClubs: openAppts,
      actionTaken: "none",
      note: "No automatic closure — prepare separate reversible cleanup under new approval",
      reversibleCleanupPlan:
        "For each club with multiple open head_coach rows: evidence-review career end dates from provider; set end_date only with documented source; never invent dates; TX + before/after evidence",
    };

    const after = await dbSnapshot(primary.sql);
    const storageGrowth = after.databaseBytes - before.databaseBytes;
    if (storageGrowth > PHASE63C3A_MAX_STORAGE_BYTES) {
      console.log(
        JSON.stringify({
          ok: false,
          stage: "storage_budget",
          growth: storageGrowth,
          max: PHASE63C3A_MAX_STORAGE_BYTES,
        }),
      );
      process.exit(1);
    }

    const preservedPlayers = await primary.sql`
      select count(*)::int as n from core.players
      where id = any(${[...originalPlayerSet]}::uuid[])
    `;
    const preservedCoaches = await primary.sql`
      select count(*)::int as n from core.coaches
      where id = any(${[...originalCoachSet]}::uuid[])
    `;
    const orphans = await primary.sql`
      select
        (select count(*)::int from core.player_nationalities pn
          where not exists (select 1 from core.players p where p.id = pn.player_id)) as orphan_nats,
        (select count(*)::int from core.player_season_memberships m
          where not exists (select 1 from core.players p where p.id = m.player_id)
             or not exists (select 1 from core.teams t where t.id = m.team_id)) as orphan_mems,
        (select count(*)::int from core.coach_appointments a
          where not exists (select 1 from core.coaches c where c.id = a.coach_id)
             or not exists (select 1 from core.teams t where t.id = a.team_id)) as orphan_appts,
        (select count(*)::int from core.player_positions pp
          where not exists (select 1 from core.players p where p.id = pp.player_id)) as orphan_pos
    `;
    const dupMaps = await primary.sql`
      select provider_code, entity_kind, external_id, count(*)::int as n
      from ingestion.external_entity_ids
      group by 1,2,3 having count(*) > 1 limit 20
    `;
    const fabricatedSeason = await primary.sql`
      select count(*)::int as n from core.player_season_memberships m
      join core.teams t on t.id = m.team_id
      where m.competition_season_id is not null
        and t.slug = any(${resolved.map((r) => r.slug)}::text[])
        and m.created_at > now() - interval '2 hours'
    `;

    stages.integrity = {
      originalPlayersPreserved: Number(preservedPlayers[0]?.n) === 259,
      originalCoachesPreserved: Number(preservedCoaches[0]?.n) === 17,
      clubs: after.counts.clubs,
      missingProfiles: after.counts.missing_profiles,
      matches: after.counts.matches,
      scored: after.counts.scored,
      orphans: orphans[0],
      duplicateMappings: dupMaps,
      fabricatedSeasonMembershipsRecent: Number(fabricatedSeason[0]?.n),
    };

    const prepared = await prepareDatabaseBackup({
      connectionString: primary.directUrl,
      label: "phase63c3a-post-import",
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
    const backup = {
      ok: verify === prepared.manifest.checksum && downloadVerification.ok,
      objectKey: prepared.objectKey,
      checksumSha256: prepared.manifest.checksum,
      byteSize: prepared.manifest.byteSize,
      uploaded: prepared.uploaded,
      downloadVerification,
      backupRecoverable: false,
      restoreStatus: "pending_isolated_restore",
      restorePlan:
        "Create NEW empty DB football_hub_phase63c3a_restore on phase53-restore-verify; do not overwrite prior restore DBs. Mark recoverable only after isolated restore.",
    };

    const requestsByProvider: Record<string, number> = {};
    for (const r of requestLog) {
      if (r.cacheHit) continue;
      const p = String(r.provider);
      requestsByProvider[p] = (requestsByProvider[p] ?? 0) + 1;
    }

    const evidence = {
      phase: "6.3c.3a",
      completedAt: new Date().toISOString(),
      durationMs: performance.now() - wallT0,
      timing,
      approvals,
      backupPreflight: {
        objectKey: PHASE63C3A_BACKUP_OBJECT_KEY,
        sha256: PHASE63C3A_BACKUP_SHA256,
        recoverable: true,
        restoreEvidence: "docs/ops/phase63c3a-phase63c2-restore-evidence.json",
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
        envMutated: !(
          process.env.DATABASE_URL === envBefore.DATABASE_URL &&
          process.env.DATABASE_DIRECT_URL === envBefore.DATABASE_DIRECT_URL
        ),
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
      deferredClubs,
      newPlayers,
      reusedPlayers,
      newCoaches,
      newMemberships,
      newAppointments,
      deferredAppointments,
      verifiedHeadCoaches,
      bulkMetrics,
      metadataBefore: {
        dob: before.counts.players_with_dob,
        nationality: before.counts.player_nationalities,
        birthplace: before.counts.players_with_birthplace,
        height: before.counts.players_with_height,
        weight: before.counts.players_with_weight,
        foot: before.counts.players_with_foot,
        observationMemberships: before.counts.observation_memberships,
        seasonMemberships: before.counts.season_memberships,
      },
      metadataAfter: {
        dob: after.counts.players_with_dob,
        nationality: after.counts.player_nationalities,
        birthplace: after.counts.players_with_birthplace,
        height: after.counts.players_with_height,
        weight: after.counts.players_with_weight,
        foot: after.counts.players_with_foot,
        observationMemberships: after.counts.observation_memberships,
        seasonMemberships: after.counts.season_memberships,
      },
      perClub,
      stages,
      backup,
      remainingLimitations: [
        "Squad endpoint lacks full biographies — DOB/height/etc. not collected in Batch A",
        "AF coach career history can list multiple open entries — only latest verified as current head_coach",
        "Existing multi-open head_coach appointments not auto-closed",
        "New backup not recoverable until isolated restore",
        "Batch B not executed",
      ],
    };

    await writeFile(
      join(process.cwd(), "docs/ops/phase63c3a-import-evidence.json"),
      JSON.stringify(evidence, null, 2),
    );
    await writeFile(
      join(process.cwd(), "docs/ops/phase63c3a-backup-evidence.json"),
      JSON.stringify(backup, null, 2),
    );

    console.log(
      JSON.stringify(
        {
          ok: true,
          phase: "6.3c.3a",
          clubsImported,
          externalRequests,
          ingestionRecords,
          newPlayers,
          reusedPlayers,
          newCoaches,
          storageGrowthBytes: storageGrowth,
          backup: {
            objectKey: backup.objectKey,
            sha256: backup.checksumSha256,
          },
          evidence: "docs/ops/phase63c3a-import-evidence.json",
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
