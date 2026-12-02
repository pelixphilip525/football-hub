/**
 * Phase 6.3C.2 — integrity corrections, player enrichment, Al Nassr import.
 *
 * Approvals (exact contracts):
 *   OWNER_PHASE63C1_BUNDESLIGA_CORRECTION_TOKEN=OWNER_PHASE63C1_BUNDESLIGA_CORRECTION_OK
 *   OWNER_PHASE63C1_SAUDI307_CORRECTION_TOKEN=OWNER_PHASE63C1_SAUDI307_CORRECTION_OK
 *   OWNER_PHASE63C1_QUOTA_CONFIG_TOKEN=OWNER_PHASE63C1_QUOTA_CONFIG_OK
 *   OWNER_PHASE63C2_API_APPROVAL_TOKEN=OWNER_PHASE63C2_API_OK
 *   OWNER_PHASE63C2_IMPORT_APPROVAL_TOKEN=OWNER_PHASE63C2_IMPORT_OK
 *   OWNER_BACKUP_DUMP_APPROVAL=YES
 *   OWNER_BACKUP_UPLOAD_APPROVAL=YES
 *
 * Budgets: 30 external requests / 1500 records / 5 MiB growth.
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
import {
  bulkEnrichPlayers,
  parseHeightCm,
  parseWeightKg,
  type PlayerEnrichRow,
} from "../src/lib/ingestion/persistence/bulk-player-enrich";
import { deterministicHash } from "../src/lib/ingestion/content-hash";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { upsertExternalEntityId } from "../src/lib/db/repositories/external-ids";
import { writeSourceProvenance } from "../src/lib/db/repositories/ingestion-ops";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import {
  prepareDatabaseBackup,
  verifyBackupObjectChecksum,
} from "../src/lib/ingestion/backup-ops";
import { normalizeCountryCode, normalizeName } from "../src/lib/ingestion/normalizers/shared";
import { assertAllPhase63c2Approvals } from "./phase63c2/approvals";
import {
  applyBundesligaCorrection,
  applyFdQuotaCorrection,
  preserveStadium1374,
  reconcileSaudi307,
  rehearseBundesligaCorrection,
} from "./phase63c2/corrections";
import {
  AL_NASSR,
  ENRICHMENT_CLUBS,
  EXPECTED_BASELINE,
  MAX_PAGES_PER_CLUB,
  PHASE63C2_BACKUP_OBJECT_KEY,
  PHASE63C2_BACKUP_SHA256,
  PHASE63C2_MAX_EXTERNAL_REQUESTS,
  PHASE63C2_MAX_RECORDS,
  PHASE63C2_MAX_STORAGE_BYTES,
  RESERVED_REQUESTS_AL_NASSR,
  RESERVED_REQUESTS_PROBE,
} from "./phase63c2/scope";

type Snapshot = {
  databaseBytes: number;
  counts: Record<string, number>;
};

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
      (select count(*)::int from core.players where preferred_foot is not null) as players_with_foot
  `;
  return {
    databaseBytes: Number(size[0]?.bytes ?? 0),
    counts: Object.fromEntries(
      Object.entries(rows[0] ?? {}).map(([k, v]) => [k, Number(v)]),
    ) as Record<string, number>,
  };
}

const NATIONALITY_NAME_TO_ISO2: Record<string, string> = {
  england: "GB",
  scotland: "GB",
  wales: "GB",
  "northern ireland": "GB",
  "united kingdom": "GB",
  spain: "ES",
  germany: "DE",
  france: "FR",
  portugal: "PT",
  netherlands: "NL",
  belgium: "BE",
  italy: "IT",
  brazil: "BR",
  argentina: "AR",
  uruguay: "UY",
  croatia: "HR",
  serbia: "RS",
  switzerland: "CH",
  austria: "AT",
  turkey: "TR",
  türkiye: "TR",
  "saudi arabia": "SA",
  morocco: "MA",
  senegal: "SN",
  nigeria: "NG",
  ghana: "GH",
  egypt: "EG",
  japan: "JP",
  "south korea": "KR",
  "korea republic": "KR",
  usa: "US",
  "united states": "US",
  canada: "CA",
  mexico: "MX",
  poland: "PL",
  denmark: "DK",
  sweden: "SE",
  norway: "NO",
  ireland: "IE",
  "republic of ireland": "IE",
  colombia: "CO",
  chile: "CL",
  ecuador: "EC",
  peru: "PE",
  algeria: "DZ",
  tunisia: "TN",
  cameroon: "CM",
  "ivory coast": "CI",
  "côte d'ivoire": "CI",
  mali: "ML",
  guinea: "GN",
  slovenia: "SI",
  slovakia: "SK",
  "czech republic": "CZ",
  czechia: "CZ",
  hungary: "HU",
  romania: "RO",
  ukraine: "UA",
  russia: "RU",
  australia: "AU",
  "new zealand": "NZ",
  paraguay: "PY",
  venezuela: "VE",
  "costa rica": "CR",
  jamaica: "JM",
  iceland: "IS",
  finland: "FI",
  greece: "GR",
  albania: "AL",
  bosnia: "BA",
  "bosnia-herzegovina": "BA",
  "bosnia and herzegovina": "BA",
  kosovo: "XK",
  montenegro: "ME",
  "north macedonia": "MK",
  macedonia: "MK",
  georgia: "GE",
  armenia: "AM",
  israel: "IL",
  iran: "IR",
  iraq: "IQ",
  "united arab emirates": "AE",
  qatar: "QA",
  china: "CN",
  "hong kong": "HK",
};

function resolveNationalityIso2(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const code = normalizeCountryCode(raw);
  if (code) return code;
  return NATIONALITY_NAME_TO_ISO2[normalizeName(raw)] ?? null;
}

type AfPlayerBio = {
  externalId: string;
  dateOfBirth: string | null;
  placeOfBirth: string | null;
  nationalityRaw: string | null;
  heightCm: number | null;
  weightKg: number | null;
  preferredFoot: string | null;
};

function parseAfPlayersPage(payload: Record<string, unknown>): {
  players: AfPlayerBio[];
  currentPage: number;
  totalPages: number;
} {
  const paging = (payload.paging as Record<string, unknown> | undefined) ?? {};
  const response = (payload.response as Array<Record<string, unknown>> | undefined) ?? [];
  const players: AfPlayerBio[] = [];
  for (const row of response) {
    const player = (row.player as Record<string, unknown> | undefined) ?? row;
    const birth = (player.birth as Record<string, unknown> | undefined) ?? {};
    const id = player.id != null ? String(player.id) : null;
    if (!id) continue;
    players.push({
      externalId: id,
      dateOfBirth: birth.date ? String(birth.date).slice(0, 10) : null,
      placeOfBirth: birth.place ? String(birth.place) : null,
      nationalityRaw: player.nationality ? String(player.nationality) : null,
      heightCm: parseHeightCm(player.height),
      weightKg: parseWeightKg(player.weight),
      preferredFoot: null, // AF free player payload does not reliably expose foot
    });
  }
  return {
    players,
    currentPage: Number(paging.current ?? 1),
    totalPages: Number(paging.total ?? 1),
  };
}

function parseAfSquad(payload: Record<string, unknown>): {
  teamName: string | null;
  observationDate: string;
  players: Array<{
    externalId: string;
    fullName: string;
    displayName: string;
    position: string | null;
    shirtNumber: number | null;
  }>;
} {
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

function parseAfCoaches(payload: Record<string, unknown>): Array<{
  externalId: string;
  fullName: string;
  displayName: string;
  dateOfBirth: string | null;
  nationalityRaw: string | null;
  startDate: string | null;
  endDate: string | null;
  role: string;
}> {
  const response = (payload.response as Array<Record<string, unknown>> | undefined) ?? [];
  const out: Array<{
    externalId: string;
    fullName: string;
    displayName: string;
    dateOfBirth: string | null;
    nationalityRaw: string | null;
    startDate: string | null;
    endDate: string | null;
    role: string;
  }> = [];
  for (const row of response) {
    const id = row.id != null ? String(row.id) : null;
    const name = row.name ? String(row.name) : null;
    if (!id || !name) continue;
    const birth = (row.birth as Record<string, unknown> | undefined) ?? {};
    const career = (row.career as Array<Record<string, unknown>> | undefined) ?? [];
    // Prefer open appointment for Al Nassr team 2939
    const nassr = career.find(
      (c) =>
        String((c.team as Record<string, unknown> | undefined)?.id ?? "") ===
          String(AL_NASSR.afTeamId) &&
        (c.end == null || c.end === "" || String(c.end) === "null"),
    );
    const latestNassr = [...career]
      .filter(
        (c) =>
          String((c.team as Record<string, unknown> | undefined)?.id ?? "") ===
          String(AL_NASSR.afTeamId),
      )
      .sort((a, b) => String(b.start ?? "").localeCompare(String(a.start ?? "")))[0];
    const pick = nassr ?? latestNassr;
    out.push({
      externalId: id,
      fullName: name,
      displayName: name,
      dateOfBirth: birth.date ? String(birth.date).slice(0, 10) : null,
      nationalityRaw: row.nationality ? String(row.nationality) : null,
      startDate: pick?.start ? String(pick.start).slice(0, 10) : null,
      endDate: pick?.end ? String(pick.end).slice(0, 10) : null,
      role: "head_coach",
    });
  }
  return out;
}

async function main() {
  const execute = process.argv.includes("--execute");
  let approvals: Record<string, string>;
  try {
    approvals = assertAllPhase63c2Approvals();
  } catch (e) {
    console.log(e instanceof Error ? e.message : e);
    process.exit(2);
  }
  if (!execute) {
    console.log(
      JSON.stringify({
        ok: false,
        message: "Approvals present. Pass --execute to run Phase 6.3C.2.",
        approvals,
      }),
    );
    process.exit(2);
  }

  const wallT0 = performance.now();
  const tools = checkPgTools(18);
  const restoreEvidence = JSON.parse(
    await readFile(
      join(process.cwd(), "docs/ops/phase63c1-phase63b-restore-evidence.json"),
      "utf8",
    ),
  ) as {
    backupRecoverable?: boolean;
    objectKey?: string;
    checksumSha256?: string;
  };
  const backupOk =
    restoreEvidence.backupRecoverable === true &&
    restoreEvidence.objectKey === PHASE63C2_BACKUP_OBJECT_KEY &&
    restoreEvidence.checksumSha256 === PHASE63C2_BACKUP_SHA256;
  if (!backupOk) {
    console.log(
      JSON.stringify({
        ok: false,
        stage: "backup_preflight",
        expected: {
          objectKey: PHASE63C2_BACKUP_OBJECT_KEY,
          sha256: PHASE63C2_BACKUP_SHA256,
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
  let externalRequests = 0;
  let ingestionRecords = 0;
  const payloadCache = new Map<string, unknown>();
  const cacheDir = join(process.cwd(), ".tmp", "phase63c2-payloads");
  await mkdir(cacheDir, { recursive: true });

  const budgetTransport = (provider: string): typeof fetch => {
    return async (input, init) => {
      if (externalRequests >= PHASE63C2_MAX_EXTERNAL_REQUESTS) {
        throw new Error(
          `Phase 6.3C.2 external request budget exhausted (${PHASE63C2_MAX_EXTERNAL_REQUESTS})`,
        );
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
    // database bytes may drift slightly; warn but fail only if growth already over budget baseline drift > 1MiB
    if (Math.abs(before.databaseBytes - b.databaseBytes) > 1_048_576) {
      mismatches.push(
        `databaseBytes: expected ~${b.databaseBytes} got ${before.databaseBytes}`,
      );
    }
    if (mismatches.length) {
      console.log(
        JSON.stringify({ ok: false, stage: "baseline", mismatches, counts: c }, null, 2),
      );
      process.exit(1);
    }

    const metadataBefore = {
      dob: c.players_with_dob,
      nationality: c.player_nationalities,
      birthplace: c.players_with_birthplace,
      height: c.players_with_height,
      weight: c.players_with_weight,
      foot: c.players_with_foot,
      positions: c.player_positions,
    };

    const existingPlayerIds = await primary.sql<{ id: string }[]>`
      select p.id::text
      from core.players p
      order by p.slug
    `;
    const existingPlayerIdSet = new Set(existingPlayerIds.map((r) => String(r.id)));
    if (existingPlayerIdSet.size !== 228) {
      console.log(
        JSON.stringify({
          ok: false,
          stage: "baseline",
          message: `Expected 228 player UUIDs, got ${existingPlayerIdSet.size}`,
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
      ownerApprovalToken: process.env.OWNER_PHASE63C2_IMPORT_APPROVAL_TOKEN?.trim(),
      expectedApprovalToken: "OWNER_PHASE63C2_IMPORT_OK",
      databaseTarget: "primary",
      store,
      durableSqlStore: true,
      providerCode: "api_football",
      entityKinds: ["player", "coach", "player_membership", "coach_appointment"],
      estimatedApiRequests: 25,
      maxApiRequests: PHASE63C2_MAX_EXTERNAL_REQUESTS,
      estimatedRecords: 900,
      maxRecords: PHASE63C2_MAX_RECORDS,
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
      storageBytes: before.databaseBytes,
      approvals,
    };
    if (!pre.ok) {
      console.log(JSON.stringify({ ok: false, stage: "preflight", stages }, null, 2));
      process.exit(2);
    }

    // --- Stage A: TEST rehearsals ---
    stages.testBundesligaRehearsal = await rehearseBundesligaCorrection(test.sql);

    // --- Stage B: production corrections ---
    stages.bundesligaCorrection = await applyBundesligaCorrection(primary.sql);
    stages.saudi307 = await reconcileSaudi307(primary.sql);
    stages.stadium1374 = await preserveStadium1374(primary.sql);
    stages.fdQuota = await applyFdQuotaCorrection(primary.sql);

    // --- Stage C/D: enrichment ---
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
      if (payloadCache.has(key)) {
        return payloadCache.get(key) as Record<string, unknown>;
      }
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

    const countryCache = new Map<string, string>();
    async function ensureCountryIso2(iso2: string): Promise<string | null> {
      if (countryCache.has(iso2)) return countryCache.get(iso2)!;
      const existing = await primary.sql`
        select id::text from core.countries where iso2 = ${iso2} limit 1
      `;
      if (existing[0]) {
        countryCache.set(iso2, String(existing[0].id));
        return String(existing[0].id);
      }
      if (ingestionRecords >= PHASE63C2_MAX_RECORDS) return null;
      return withExplicitDb(primary.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({
          sql: primary.sql,
        });
        const merged = { iso2, iso3: null, name: iso2 };
        const r = await persistCanonical({
          entityKind: "country",
          merged,
          contentHash: deterministicHash(merged),
          action: "insert",
          providerCode: "manual",
          externalId: `iso2:${iso2}`,
        });
        if (r.ok && r.domainId) {
          ingestionRecords += 1;
          countryCache.set(iso2, r.domainId);
          return r.domainId;
        }
        return null;
      });
    }

    // Map AF external id -> player id/entity for the 228
    const playerMaps = await primary.sql<{
      external_id: string;
      player_id: string;
      entity_id: string;
      club_slug: string | null;
    }[]>`
      select e.external_id,
             p.id::text as player_id,
             p.entity_id::text as entity_id,
             t.slug as club_slug
      from ingestion.external_entity_ids e
      join core.players p on p.entity_id = e.canonical_entity_id
      left join lateral (
        select tm.slug
        from core.player_season_memberships m
        join core.teams tm on tm.id = m.team_id
        where m.player_id = p.id
        order by m.start_date desc
        limit 1
      ) t on true
      where e.provider_code = 'api_football'
        and e.entity_kind = 'player'
    `;
    const byAfId = new Map(
      playerMaps.map((r) => [
        String(r.external_id),
        {
          playerId: String(r.player_id),
          entityId: String(r.entity_id),
          clubSlug: r.club_slug ? String(r.club_slug) : null,
        },
      ]),
    );

    const enrichRows: PlayerEnrichRow[] = [];
    const enrichStats = {
      examined: 0,
      matched: 0,
      deferredHistorical: 0,
      clubs: {} as Record<string, unknown>,
    };

    // Capability probe — one team/season page
    const probeClub = ENRICHMENT_CLUBS[0]!;
    let workingSeason: number | null = null;
    {
      const remainingForEnrich =
        PHASE63C2_MAX_EXTERNAL_REQUESTS -
        RESERVED_REQUESTS_AL_NASSR -
        externalRequests;
      if (remainingForEnrich > RESERVED_REQUESTS_PROBE) {
        for (const season of probeClub.seasonsPrefer) {
          if (externalRequests >= PHASE63C2_MAX_EXTERNAL_REQUESTS - RESERVED_REQUESTS_AL_NASSR) {
            break;
          }
          const cacheKey = `af_players_${probeClub.afTeamId}_${season}_1`;
          let payload = await loadCache(cacheKey);
          if (!payload) {
            const res = await af.players({
              team: probeClub.afTeamId,
              season,
              page: 1,
            });
            if (!res.ok) {
              failedRequests.push({
                provider: "api_football",
                path: `/players?team=${probeClub.afTeamId}&season=${season}`,
                message: res.message,
              });
              if (/plan|subscription|not available|permission/i.test(res.message)) {
                restricted.push({
                  provider: "api_football",
                  operation: "players",
                  season,
                  message: res.message,
                });
                continue;
              }
              continue;
            }
            payload = res.data as Record<string, unknown>;
            const errors = payload.errors;
            const hasErr =
              (Array.isArray(errors) && errors.length > 0) ||
              (errors &&
                typeof errors === "object" &&
                Object.keys(errors as object).length > 0);
            if (hasErr) {
              restricted.push({
                provider: "api_football",
                operation: "players",
                season,
                errors,
              });
              continue;
            }
            await remember(cacheKey, payload);
          }
          const parsed = parseAfPlayersPage(payload);
          if (parsed.players.length > 0) {
            workingSeason = season;
            stages.enrichmentProbe = {
              ok: true,
              team: probeClub.afTeamId,
              season,
              pagePlayers: parsed.players.length,
              totalPages: parsed.totalPages,
            };
            break;
          }
        }
      }
    }
    if (workingSeason == null) {
      stages.enrichmentProbe = {
        ok: false,
        message: "No usable AF /players team+season page within budget",
      };
    }

    // Collect pages per club
    for (const club of ENRICHMENT_CLUBS) {
      if (workingSeason == null) break;
      const clubBios: AfPlayerBio[] = [];
      let seasonUsed = workingSeason;
      let pagesFetched = 0;
      let totalPages = 1;

      for (let page = 1; page <= Math.min(totalPages, MAX_PAGES_PER_CLUB); page++) {
        if (
          externalRequests >=
          PHASE63C2_MAX_EXTERNAL_REQUESTS - RESERVED_REQUESTS_AL_NASSR
        ) {
          stages.enrichmentBudgetStop = {
            atClub: club.key,
            page,
            externalRequests,
          };
          break;
        }
        const cacheKey = `af_players_${club.afTeamId}_${seasonUsed}_${page}`;
        let payload = await loadCache(cacheKey);
        if (!payload) {
          const res = await af.players({
            team: club.afTeamId,
            season: seasonUsed,
            page,
          });
          if (!res.ok) {
            failedRequests.push({
              provider: "api_football",
              path: `/players?team=${club.afTeamId}&season=${seasonUsed}&page=${page}`,
              message: res.message,
            });
            // Try next preferred season once for page 1 only
            if (page === 1) {
              for (const alt of club.seasonsPrefer) {
                if (alt === seasonUsed) continue;
                if (
                  externalRequests >=
                  PHASE63C2_MAX_EXTERNAL_REQUESTS - RESERVED_REQUESTS_AL_NASSR
                ) {
                  break;
                }
                const altRes = await af.players({
                  team: club.afTeamId,
                  season: alt,
                  page: 1,
                });
                if (altRes.ok) {
                  payload = altRes.data as Record<string, unknown>;
                  seasonUsed = alt;
                  await remember(
                    `af_players_${club.afTeamId}_${alt}_1`,
                    payload,
                  );
                  break;
                }
              }
            }
            if (!payload) break;
          } else {
            payload = res.data as Record<string, unknown>;
            await remember(cacheKey, payload);
          }
        }
        const parsed = parseAfPlayersPage(payload!);
        pagesFetched += 1;
        totalPages = Math.max(1, parsed.totalPages);
        clubBios.push(...parsed.players);
        if (page >= totalPages) break;
      }

      let matched = 0;
      let deferred = 0;
      for (const bio of clubBios) {
        enrichStats.examined += 1;
        const existing = byAfId.get(bio.externalId);
        if (!existing) {
          deferred += 1;
          enrichStats.deferredHistorical += 1;
          continue;
        }
        matched += 1;
        enrichStats.matched += 1;
        let nationalityCountryId: string | null = null;
        const iso2 = resolveNationalityIso2(bio.nationalityRaw);
        if (iso2) {
          nationalityCountryId = await ensureCountryIso2(iso2);
        }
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
      }
      enrichStats.clubs[club.key] = {
        season: seasonUsed,
        pagesFetched,
        totalPages,
        bios: clubBios.length,
        matched,
        deferredHistorical: deferred,
      };
    }

    // TEST enrich rehearsal (synthetic)
    {
      const prefix = `c2enrich_${Date.now().toString(36)}`;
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
      let testEnrich: unknown = null;
      if (pid) {
        const ent = await test.sql`
          select entity_id::text from core.players where id = ${pid}::uuid
        `;
        testEnrich = await bulkEnrichPlayers({
          sql: test.sql,
          rows: [
            {
              playerId: pid,
              entityId: String(ent[0]?.entity_id),
              dateOfBirth: "1999-01-15",
              placeOfBirth: "Test City",
              heightCm: 180,
              weightKg: 75,
              providerCode: "manual",
            },
          ],
        });
      }
      stages.testEnrichRehearsal = { persist: synth, enrich: testEnrich };
    }

    // Production bulk enrich
    const enrichResult = await bulkEnrichPlayers({
      sql: primary.sql,
      rows: enrichRows,
      chunkSize: 100,
    });
    stages.enrichment = {
      stats: enrichStats,
      result: enrichResult,
      bulkPath: "bulkEnrichPlayers",
      throughputPlayersPerSec:
        enrichResult.elapsedMs > 0
          ? (enrichResult.updatedPlayers / enrichResult.elapsedMs) * 1000
          : null,
    };

    // Idempotent enrich replay sample
    const enrichReplay = await bulkEnrichPlayers({
      sql: primary.sql,
      rows: enrichRows.slice(0, Math.min(50, enrichRows.length)),
      chunkSize: 50,
    });
    stages.enrichmentReplay = {
      examined: enrichReplay.examined,
      updated: enrichReplay.updatedPlayers,
      unchanged: enrichReplay.unchangedPlayers,
      sqlRoundTrips: enrichReplay.sqlRoundTrips,
    };

    await withExplicitDb(primary.db, async () => {
      await advanceCheckpointAfterCommit({
        workload: "phase63c2_enrichment",
        provider: "api_football",
        coverage: {
          cursor: `phase63c2:enrich:${workingSeason ?? "none"}`,
          datasetVersion: `matched=${enrichStats.matched};updated=${enrichResult.updatedPlayers}`,
        },
        cursor: "phase63c2:enrichment",
        status: "completed",
      });
    });

    // --- Stage E: Al Nassr ---
    const alNassrResult: Record<string, unknown> = {
      attempted: true,
    };
    {
      const clubRow = await primary.sql`
        select id::text, entity_id::text, slug, name
        from core.teams
        where id = ${AL_NASSR.clubId}::uuid
        limit 1
      `;
      if (!clubRow[0] || String(clubRow[0].slug) !== AL_NASSR.slug) {
        alNassrResult.ok = false;
        alNassrResult.reason = "club_uuid_mismatch";
      } else {
        const squadKey = `af_squad_${AL_NASSR.afTeamId}`;
        let squadPayload = await loadCache(squadKey);
        if (!squadPayload) {
          if (externalRequests >= PHASE63C2_MAX_EXTERNAL_REQUESTS) {
            alNassrResult.ok = false;
            alNassrResult.reason = "request_budget";
          } else {
            const res = await af.squads(AL_NASSR.afTeamId);
            if (!res.ok) {
              failedRequests.push({
                provider: "api_football",
                path: `/players/squads?team=${AL_NASSR.afTeamId}`,
                message: res.message,
              });
              alNassrResult.ok = false;
              alNassrResult.squadError = res.message;
            } else {
              squadPayload = res.data as Record<string, unknown>;
              await remember(squadKey, squadPayload);
            }
          }
        }
        const coachKey = `af_coach_${AL_NASSR.afTeamId}`;
        let coachPayload = await loadCache(coachKey);
        if (!coachPayload && !alNassrResult.squadError) {
          if (externalRequests >= PHASE63C2_MAX_EXTERNAL_REQUESTS) {
            alNassrResult.coachSkipped = "request_budget";
          } else {
            const res = await af.coaches({ team: AL_NASSR.afTeamId });
            if (!res.ok) {
              failedRequests.push({
                provider: "api_football",
                path: `/coachs?team=${AL_NASSR.afTeamId}`,
                message: res.message,
              });
              alNassrResult.coachError = res.message;
            } else {
              coachPayload = res.data as Record<string, unknown>;
              await remember(coachKey, coachPayload);
            }
          }
        }

        if (squadPayload) {
          const squad = parseAfSquad(squadPayload);
          const nameOk =
            squad.teamName &&
            (normalizeName(squad.teamName).includes("nassr") ||
              normalizeName(String(clubRow[0].name)).includes(
                normalizeName(squad.teamName),
              ));
          if (!nameOk) {
            alNassrResult.ok = false;
            alNassrResult.reason = "af_team_name_mismatch";
            alNassrResult.got = squad.teamName;
          } else {
            // TEST rehearsal with bulk path
            const testBulk = await bulkPersistPlayers({
              sql: test.sql,
              rows: squad.players.slice(0, 5).map((p) => ({
                fullName: `TEST ${p.fullName}`,
                displayName: `TEST ${p.displayName}`,
                slug: `test-${slugify(p.displayName)}-${p.externalId}-c2`,
                primaryPositionCode: p.position,
                providerCode: "api_football",
                externalId: `test-c2-${p.externalId}`,
                shirtNumber: p.shirtNumber,
              })),
              chunkSize: 5,
            });
            alNassrResult.testRehearsal = {
              inserted: testBulk.insertedPlayers,
              sqlRoundTrips: testBulk.sqlRoundTrips,
              elapsedMs: testBulk.elapsedMs,
            };

            // Production bulk persist
            const bulkRows = [];
            for (const p of squad.players) {
              if (ingestionRecords >= PHASE63C2_MAX_RECORDS) break;
              bulkRows.push({
                fullName: p.fullName,
                displayName: p.displayName,
                slug: `${slugify(p.displayName)}-${p.externalId}`,
                primaryPositionCode: p.position,
                providerCode: "api_football" as const,
                externalId: p.externalId,
                teamId: AL_NASSR.clubId,
                membershipStartDate: squad.observationDate,
                shirtNumber: p.shirtNumber,
              });
              ingestionRecords += 1;
            }
            const t0 = performance.now();
            const bulk = await bulkPersistPlayers({
              sql: primary.sql,
              rows: bulkRows,
              chunkSize: 100,
            });
            const wall = performance.now() - t0;
            alNassrResult.bulkPersist = {
              path: "bulkPersistPlayers",
              insertedPlayers: bulk.insertedPlayers,
              unchangedPlayers: bulk.unchangedPlayers,
              insertedMemberships: bulk.insertedMemberships,
              insertedPositions: bulk.insertedPositions,
              insertedMappings: bulk.insertedMappings,
              insertedProvenance: bulk.insertedProvenance,
              sqlRoundTrips: bulk.sqlRoundTrips,
              batchSizes: bulk.batchSizes,
              deferred: bulk.deferred,
              elapsedMs: bulk.elapsedMs,
              wallMs: wall,
              throughputPlayersPerSec:
                bulk.elapsedMs > 0
                  ? (bulk.insertedPlayers / bulk.elapsedMs) * 1000
                  : null,
            };
            alNassrResult.squadPlayerCount = squad.players.length;
            alNassrResult.observationDate = squad.observationDate;
            alNassrResult.competitionSeasonId = null;

            // Coaches via per-entity (small N) — not bulkPersistPlayers
            const coaches = coachPayload ? parseAfCoaches(coachPayload) : [];
            alNassrResult.coachPayloadCount = coaches.length;
            let coachesInserted = 0;
            let appointmentsInserted = 0;
            await withExplicitDb(primary.db, async () => {
              const { persistCanonical } = createProductionPersistCanonical({
                sql: primary.sql,
              });
              for (const coach of coaches) {
                if (ingestionRecords >= PHASE63C2_MAX_RECORDS) break;
                // Prefer coaches with Al Nassr startDate; skip undated career noise
                if (!coach.startDate) {
                  alNassrResult[`deferred_coach_${coach.externalId}`] =
                    "missing_start_date";
                  continue;
                }
                const natIso = resolveNationalityIso2(coach.nationalityRaw);
                const merged = {
                  fullName: coach.fullName,
                  displayName: coach.displayName,
                  slug: `${slugify(coach.displayName)}-${coach.externalId}`,
                  dateOfBirth: coach.dateOfBirth,
                  nationalityIso2: natIso ? [natIso] : [],
                };
                const cr = await persistCanonical({
                  entityKind: "coach",
                  merged,
                  contentHash: deterministicHash(merged),
                  action: "insert",
                });
                ingestionRecords += 1;
                if (!cr.ok || !cr.domainId || !cr.canonicalId) continue;
                if (cr.action === "insert") coachesInserted += 1;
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
                  payload: {
                    externalId: coach.externalId,
                    phase: "6.3c.2",
                    club: "al_nassr",
                  },
                });
                const appt = {
                  coachId: cr.domainId,
                  teamId: AL_NASSR.clubId,
                  role: coach.role,
                  startDate: coach.startDate,
                  endDate: coach.endDate,
                };
                const ar = await persistCanonical({
                  entityKind: "coach_appointment",
                  merged: appt,
                  contentHash: deterministicHash(appt),
                  action: "insert",
                });
                if (ar.ok && ar.action === "insert") appointmentsInserted += 1;
              }
            });
            alNassrResult.coachesInserted = coachesInserted;
            alNassrResult.appointmentsInserted = appointmentsInserted;
            alNassrResult.ok = true;

            // Idempotent replay
            const replay = await bulkPersistPlayers({
              sql: primary.sql,
              rows: bulkRows,
              chunkSize: 100,
            });
            alNassrResult.idempotentReplay = {
              insertedPlayers: replay.insertedPlayers,
              unchangedPlayers: replay.unchangedPlayers,
              sqlRoundTrips: replay.sqlRoundTrips,
              ok: replay.insertedPlayers === 0,
            };

            await withExplicitDb(primary.db, async () => {
              await advanceCheckpointAfterCommit({
                workload: "phase63c2_al_nassr",
                provider: "api_football",
                coverage: {
                  cursor: `phase63c2:al_nassr:${squad.observationDate}`,
                  datasetVersion: `players=${bulk.insertedPlayers};coaches=${coachesInserted}`,
                },
                cursor: "phase63c2:al_nassr",
                status: "completed",
              });
            });
          }
        }
      }
    }
    stages.alNassr = alNassrResult;

    // --- Stage F: coach appointment audit (read-only) ---
    const openAppts = await primary.sql`
      select t.slug as club_slug,
             count(*)::int as open_count,
             array_agg(c.display_name order by a.start_date) as coaches,
             array_agg(a.start_date::text order by a.start_date) as starts
      from core.coach_appointments a
      join core.teams t on t.id = a.team_id
      join core.coaches c on c.id = a.coach_id
      where a.end_date is null and a.role = 'head_coach'
      group by t.slug
      having count(*) > 1
      order by t.slug
    `;
    stages.coachAppointmentAudit = {
      multiOpenHeadCoachClubs: openAppts,
      note: "No automatic closure — provider career-history noise / incomplete end dates. Separate repair approval required.",
      actionTaken: "none",
    };

    const after = await dbSnapshot(primary.sql);
    const storageGrowth = after.databaseBytes - before.databaseBytes;
    if (storageGrowth > PHASE63C2_MAX_STORAGE_BYTES) {
      console.log(
        JSON.stringify({
          ok: false,
          stage: "storage_budget",
          growth: storageGrowth,
          max: PHASE63C2_MAX_STORAGE_BYTES,
        }),
      );
      process.exit(1);
    }

    // Integrity checks
    const preservedPlayers = await primary.sql`
      select count(*)::int as n from core.players
      where id = any(${[...existingPlayerIdSet]}::uuid[])
    `;
    const orphanNats = await primary.sql`
      select count(*)::int as n from core.player_nationalities pn
      where not exists (select 1 from core.players p where p.id = pn.player_id)
    `;
    const orphanMems = await primary.sql`
      select count(*)::int as n from core.player_season_memberships m
      where not exists (select 1 from core.players p where p.id = m.player_id)
         or not exists (select 1 from core.teams t where t.id = m.team_id)
    `;
    const orphanAppts = await primary.sql`
      select count(*)::int as n from core.coach_appointments a
      where not exists (select 1 from core.coaches c where c.id = a.coach_id)
         or not exists (select 1 from core.teams t where t.id = a.team_id)
    `;
    const dupMaps = await primary.sql`
      select provider_code, entity_kind, external_id, count(*)::int as n
      from ingestion.external_entity_ids
      group by provider_code, entity_kind, external_id
      having count(*) > 1
      limit 20
    `;
    const fabricatedSeasons = await primary.sql`
      select count(*)::int as n
      from core.player_season_memberships
      where team_id = ${AL_NASSR.clubId}::uuid
        and competition_season_id is not null
    `;

    stages.integrity = {
      existingPlayersPreserved: Number(preservedPlayers[0]?.n) === 228,
      clubs: after.counts.clubs,
      missingProfiles: after.counts.missing_profiles,
      matches: after.counts.matches,
      scored: after.counts.scored,
      orphanNationalities: Number(orphanNats[0]?.n),
      orphanMemberships: Number(orphanMems[0]?.n),
      orphanAppointments: Number(orphanAppts[0]?.n),
      duplicateMappings: dupMaps,
      alNassrSeasonMemberships: Number(fabricatedSeasons[0]?.n),
      germanBundesliga: (
        await primary.sql`
          select co.iso2, er.canonical_key
          from core.competitions c
          join core.countries co on co.id = c.country_id
          join core.entity_registry er on er.id = c.entity_id
          where c.slug = 'bundesliga'
        `
      )[0],
      austrianBundesliga: (
        await primary.sql`
          select co.iso2, er.canonical_key
          from core.competitions c
          join core.countries co on co.id = c.country_id
          join core.entity_registry er on er.id = c.entity_id
          where c.slug = 'austrian-bundesliga'
        `
      )[0],
    };

    // Backup
    let backup: Record<string, unknown> | null = null;
    const prepared = await prepareDatabaseBackup({
      connectionString: primary.directUrl,
      label: "phase63c2-post-import",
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
        "Create NEW empty DB on phase53-restore-verify (do not overwrite phase63b_restore or prior). Mark recoverable only after isolated restore succeeds.",
    };

    const requestsByProvider: Record<string, number> = {};
    for (const r of requestLog) {
      if (r.cacheHit) continue;
      const p = String(r.provider);
      requestsByProvider[p] = (requestsByProvider[p] ?? 0) + 1;
    }

    const metadataAfter = {
      dob: after.counts.players_with_dob,
      nationality: after.counts.player_nationalities,
      birthplace: after.counts.players_with_birthplace,
      height: after.counts.players_with_height,
      weight: after.counts.players_with_weight,
      foot: after.counts.players_with_foot,
      positions: after.counts.player_positions,
    };

    const evidence = {
      phase: "6.3c.2",
      completedAt: new Date().toISOString(),
      durationMs: performance.now() - wallT0,
      approvals,
      backupPreflight: {
        objectKey: PHASE63C2_BACKUP_OBJECT_KEY,
        sha256: PHASE63C2_BACKUP_SHA256,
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
      metadataBefore,
      metadataAfter,
      enrichmentOfOriginal228: {
        examined: enrichStats.examined,
        matchedExisting: enrichStats.matched,
        deferredHistorical: enrichStats.deferredHistorical,
        updated: enrichResult.updatedPlayers,
        unchanged: enrichResult.unchangedPlayers,
        deferred: enrichResult.deferred,
      },
      stages,
      backup,
      remainingLimitations: [
        "AF preferred_foot not available on free /players payload",
        "Historical AF players without existing mapping deferred (not created)",
        "Stadium AF 1374 remains open — insufficient merge evidence",
        "Multi-open head_coach appointments not auto-closed",
        "New backup not marked recoverable until isolated restore",
        "FD team enrichment unused this phase — AF exact-id path preferred within request budget",
      ],
      proposedPhase63c3: {
        scope: "~23 additional featured clubs toward ~30 total",
        approvals: ["OWNER_PHASE63C3_API_OK", "OWNER_PHASE63C3_IMPORT_OK"],
        estimate: "50–80 API requests across multi-phase if needed",
      },
    };

    await writeFile(
      join(process.cwd(), "docs/ops/phase63c2-import-evidence.json"),
      JSON.stringify(evidence, null, 2),
    );
    await writeFile(
      join(process.cwd(), "docs/ops/phase63c2-backup-evidence.json"),
      JSON.stringify(backup, null, 2),
    );

    console.log(
      JSON.stringify(
        {
          ok: true,
          phase: "6.3c.2",
          externalRequests,
          ingestionRecords,
          storageGrowthBytes: storageGrowth,
          players: {
            before: before.counts.players,
            after: after.counts.players,
          },
          enrichmentUpdated: enrichResult.updatedPlayers,
          alNassr: {
            ok: alNassrResult.ok,
            inserted: (alNassrResult.bulkPersist as { insertedPlayers?: number } | undefined)
              ?.insertedPlayers,
          },
          backup: {
            objectKey: backup.objectKey,
            sha256: backup.checksumSha256,
          },
          evidence: "docs/ops/phase63c2-import-evidence.json",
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
