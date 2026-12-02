/**
 * Phase 6.3B — first controlled player/coach/squad import (max 8 clubs).
 *
 * Approvals:
 *   OWNER_PHASE63B_API_APPROVAL_TOKEN=OWNER_PHASE63B_API_OK
 *   OWNER_PHASE63B_IMPORT_APPROVAL_TOKEN=OWNER_PHASE63B_IMPORT_OK
 *
 * Budgets: 30 external requests / 1000 ingestion records / 5 MiB growth.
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
import { createFootballDataClient } from "../src/lib/providers/football-data/operations";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";
import { withExplicitDb } from "../src/lib/db/client";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { evaluateStorageUsage } from "../src/lib/db/storage-budget";
import { runImportPreflight } from "../src/lib/ingestion/import-preflight";
import {
  createProductionPersistCanonical,
  slugify,
} from "../src/lib/ingestion/persistence/production-writers";
import { batchInsertPlayers } from "../src/lib/ingestion/persistence/batch-player-insert";
import { deterministicHash } from "../src/lib/ingestion/content-hash";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { upsertExternalEntityId } from "../src/lib/db/repositories/external-ids";
import { writeSourceProvenance } from "../src/lib/db/repositories/ingestion-ops";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import {
  prepareDatabaseBackup,
  verifyBackupObjectChecksum,
} from "../src/lib/ingestion/backup-ops";
import { normalizeFootballDataPlayer } from "../src/lib/ingestion/normalizers/football-data";
import { normalizeApiFootballPlayer } from "../src/lib/ingestion/normalizers/api-football";
import { normalizeCountryCode, normalizeName } from "../src/lib/ingestion/normalizers/shared";
import { assertPhase63bApproval } from "./phase63b/approvals";
import {
  CANDIDATE_CLUBS,
  EXPECTED_BASELINE,
  PHASE63B_BACKUP_OBJECT_KEY,
  PHASE63B_BACKUP_SHA256,
  PHASE63B_MAX_EXTERNAL_REQUESTS,
  PHASE63B_MAX_RECORDS,
  PHASE63B_MAX_STORAGE_BYTES,
} from "./phase63b/scope";

type Counters = {
  inserted: number;
  updated: number;
  unchanged: number;
  rejected: number;
  conflicts: number;
  ingestionRecords: number;
  batchPlayersInserted: number;
  batchPathExecuted: boolean;
  sqlStatementsEstimate: number;
};

function emptyCounters(): Counters {
  return {
    inserted: 0,
    updated: 0,
    unchanged: 0,
    rejected: 0,
    conflicts: 0,
    ingestionRecords: 0,
    batchPlayersInserted: 0,
    batchPathExecuted: false,
    sqlStatementsEstimate: 0,
  };
}

function addAction(c: Counters, action: string) {
  c.ingestionRecords += 1;
  if (action === "insert") c.inserted += 1;
  else if (action === "update") c.updated += 1;
  else if (action === "unchanged") c.unchanged += 1;
  else if (action === "reject") c.rejected += 1;
}

async function dbPeopleSnapshot(sql: import("postgres").Sql) {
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
      (select count(*)::int from ingestion.data_conflicts) as conflicts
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
};

function resolveNationalityIso2(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const code = normalizeCountryCode(raw);
  if (code) return code;
  const key = normalizeName(raw);
  return NATIONALITY_NAME_TO_ISO2[key] ?? null;
}

async function main() {
  const execute = process.argv.includes("--execute");
  try {
    assertPhase63bApproval("api");
    assertPhase63bApproval("import");
  } catch (e) {
    console.log(e instanceof Error ? e.message : e);
    process.exit(2);
  }
  if (!execute) {
    console.log(
      JSON.stringify({
        ok: false,
        message: "Approvals present. Pass --execute to run Phase 6.3B import.",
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
      join(process.cwd(), "docs/ops/phase63a-phase62-restore-evidence.json"),
      "utf8",
    ),
  ) as {
    backupRecoverable?: boolean;
    objectKey?: string;
    checksumSha256?: string;
  };
  const backupOk =
    restoreEvidence.backupRecoverable === true &&
    restoreEvidence.objectKey === PHASE63B_BACKUP_OBJECT_KEY &&
    restoreEvidence.checksumSha256 === PHASE63B_BACKUP_SHA256;
  if (!backupOk) {
    console.log(
      JSON.stringify({
        ok: false,
        stage: "backup_preflight",
        expected: {
          objectKey: PHASE63B_BACKUP_OBJECT_KEY,
          sha256: PHASE63B_BACKUP_SHA256,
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
  const shared = emptyCounters();
  const stages: Record<string, unknown> = {};
  const requestLog: Array<Record<string, unknown>> = [];
  const failedRequests: Array<Record<string, unknown>> = [];
  const restricted: Array<Record<string, unknown>> = [];
  const ambiguous: Array<Record<string, unknown>> = [];
  const perClub: Record<string, unknown> = {};
  let externalRequests = 0;
  const payloadCache = new Map<string, unknown>();
  const cacheDir = join(process.cwd(), ".tmp", "phase63b-payloads");
  await mkdir(cacheDir, { recursive: true });

  function budgetTransport(provider: string): typeof fetch {
    return async (input, init) => {
      if (externalRequests >= PHASE63B_MAX_EXTERNAL_REQUESTS) {
        throw new Error(
          `Phase 6.3B external request budget exhausted (${PHASE63B_MAX_EXTERNAL_REQUESTS})`,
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
  }

  const NO_RETRY = {
    maxRetries: 0,
    baseDelayMs: 0,
    maxDelayMs: 0,
    jitterRatio: 0,
  } as const;

  try {
    const before = await dbPeopleSnapshot(primary.sql);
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
    check("external_ids", b.externalIds, c.external_ids);
    check("provenance", b.provenance, c.provenance);
    check("conflicts", b.conflicts, c.conflicts);
    if (mismatches.length) {
      console.log(
        JSON.stringify({
          ok: false,
          stage: "baseline",
          mismatches,
          counts: c,
          peopleBefore: {
            players: c.players,
            coaches: c.coaches,
            memberships: c.player_memberships,
            appointments: c.coach_appointments,
          },
        }, null, 2),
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
      ownerApprovalToken: process.env.OWNER_PHASE63B_IMPORT_APPROVAL_TOKEN?.trim(),
      expectedApprovalToken: "OWNER_PHASE63B_IMPORT_OK",
      databaseTarget: "primary",
      store,
      durableSqlStore: true,
      providerCode: "football_data",
      entityKinds: ["player", "coach", "player_membership", "coach_appointment"],
      estimatedApiRequests: 20,
      maxApiRequests: PHASE63B_MAX_EXTERNAL_REQUESTS,
      estimatedRecords: 900,
      maxRecords: PHASE63B_MAX_RECORDS,
      batchSize: 40,
      maxBatchSize: 100,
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
      peopleBefore: {
        players: c.players,
        coaches: c.coaches,
        memberships: c.player_memberships,
        appointments: c.coach_appointments,
      },
      envUnchanged:
        process.env.DATABASE_URL === envBefore.DATABASE_URL &&
        process.env.DATABASE_DIRECT_URL === envBefore.DATABASE_DIRECT_URL,
      storageBytes: before.databaseBytes,
    };
    if (!pre.ok) {
      console.log(JSON.stringify({ ok: false, stage: "preflight", stages }, null, 2));
      process.exit(2);
    }

    // --- Integrity gate ---
    const bundesliga = await primary.sql`
      select c.slug, c.short_name, c.name, co.iso2 as country_iso2, c.country_id::text
      from core.competitions c
      left join core.countries co on co.id = c.country_id
      where c.slug in ('bundesliga', 'austrian-bundesliga')
      order by c.slug
    `;
    const conflicts = await primary.sql`
      select id::text, entity_kind, field_name, status,
             left_provider, right_provider,
             left(coalesce(left_value::text,''), 300) as left_value,
             left(coalesce(right_value::text,''), 300) as right_value
      from ingestion.data_conflicts
      where status = 'open'
      order by created_at
    `;
    const saudiConflict = conflicts.find((x) =>
      String(x.left_value).includes('"307"') || String(x.right_value).includes('"307"'),
    );
    const stadiumConflict = conflicts.find((x) =>
      String(x.left_value).includes('"1374"') || String(x.right_value).includes('"1374"'),
    );
    const deOk = bundesliga.some(
      (r) => String(r.slug) === "bundesliga" && String(r.country_iso2) === "DE",
    );
    const atOk = bundesliga.some(
      (r) => String(r.slug) === "austrian-bundesliga" && String(r.country_iso2) === "AT",
    );
    stages.integrityGate = {
      bundesliga,
      germanCountryOk: deOk,
      austrianCountryOk: atOk,
      countryAssociationIssue: !(deOk && atOk),
      openConflicts: conflicts,
      saudiCompetitionConflict307: saudiConflict ?? null,
      stadiumConflict1374: stadiumConflict ?? null,
      quarantineAlNassrIfSaudiConflict: Boolean(saudiConflict),
      note: !(deOk && atOk)
        ? "German/Austrian country association still incorrect — Bayern import continues via club UUID; competition country fix deferred (no auto-merge)"
        : "Competition country associations OK",
      reversibleCorrectionPlans: {
        bundesligaCountries: !(deOk && atOk)
          ? "UPDATE austrian-bundesliga.country_id to AT and bundesliga.country_id to DE under future write approval; preserve UUIDs"
          : null,
        af307:
          "Keep archived saudi-pro-league; ensure external_entity_ids for 307 points only to active pro-league entity after owner review",
        af1374:
          "Choose surviving stadium canonical; remap external id 1374; soft-archive duplicate stadium if unused",
      },
    };

    // Resolve candidate clubs — prefer verified provider external IDs, then slug, then guarded name match
    const clubsResolved: Array<{
      key: string;
      teamId: string;
      entityId: string;
      name: string;
      slug: string;
      fdExternalId: string | null;
      afExternalId: string | null;
      quarantine: boolean;
      resolveMethod: string;
    }> = [];
    for (const cand of CANDIDATE_CLUBS) {
      let pick: {
        id: string;
        entity_id: string;
        name: string;
        slug: string;
      } | null = null;
      let resolveMethod = "unresolved";

      if (cand.fdTeamIdHint != null) {
        const byFd = await primary.sql`
          select t.id::text as id, t.entity_id::text as entity_id, t.name, t.slug
          from ingestion.external_entity_ids e
          join core.teams t on t.entity_id = e.canonical_entity_id
          where e.provider_code = 'football_data'
            and e.entity_kind in ('club', 'team')
            and e.external_id = ${String(cand.fdTeamIdHint)}
            and t.team_kind = 'club'
          limit 1
        `;
        if (byFd[0]) {
          pick = {
            id: String(byFd[0].id),
            entity_id: String(byFd[0].entity_id),
            name: String(byFd[0].name),
            slug: String(byFd[0].slug),
          };
          resolveMethod = "football_data_external_id";
        }
      }

      if (!pick && cand.preferredSlugs?.length) {
        for (const slug of cand.preferredSlugs) {
          const bySlug = await primary.sql`
            select id::text as id, entity_id::text as entity_id, name, slug
            from core.teams
            where team_kind = 'club' and slug = ${slug}
            limit 1
          `;
          if (bySlug[0]) {
            pick = {
              id: String(bySlug[0].id),
              entity_id: String(bySlug[0].entity_id),
              name: String(bySlug[0].name),
              slug: String(bySlug[0].slug),
            };
            resolveMethod = "preferred_slug";
            break;
          }
        }
      }

      if (!pick) {
        const excludes = (cand.excludeNameSubstrings ?? []).map((s) => normalizeName(s));
        const hints = cand.nameHints.map((h) => normalizeName(h));
        const allClubs = await primary.sql`
          select id::text as id, entity_id::text as entity_id, name, slug
          from core.teams where team_kind = 'club'
        `;
        const candidates = allClubs.filter((r) => {
          const n = normalizeName(String(r.name));
          if (excludes.some((ex) => n.includes(ex))) return false;
          return hints.some((h) => n === h || n.startsWith(h) || h.startsWith(n));
        });
        const ranked = candidates.sort((a, b) => {
          const an = normalizeName(String(a.name));
          const bn = normalizeName(String(b.name));
          const aExact = hints.includes(an) ? 0 : 1;
          const bExact = hints.includes(bn) ? 0 : 1;
          if (aExact !== bExact) return aExact - bExact;
          return an.length - bn.length;
        });
        if (ranked[0]) {
          pick = {
            id: String(ranked[0].id),
            entity_id: String(ranked[0].entity_id),
            name: String(ranked[0].name),
            slug: String(ranked[0].slug),
          };
          resolveMethod = "guarded_name_match";
        }
      }

      if (!pick) {
        stages[`club_missing_${cand.key}`] = true;
        continue;
      }

      const maps = await primary.sql`
        select provider_code, external_id
        from ingestion.external_entity_ids
        where canonical_entity_id = ${pick.entity_id}::uuid
          and entity_kind in ('club', 'team')
      `;
      const fd = maps.find((m) => String(m.provider_code) === "football_data");
      const af = maps.find((m) => String(m.provider_code) === "api_football");
      clubsResolved.push({
        key: cand.key,
        teamId: pick.id,
        entityId: pick.entity_id,
        name: pick.name,
        slug: pick.slug,
        fdExternalId: fd
          ? String(fd.external_id)
          : cand.fdTeamIdHint != null
            ? String(cand.fdTeamIdHint)
            : null,
        afExternalId: af ? String(af.external_id) : null,
        quarantine: Boolean(
          "saudiConflictQuarantine" in cand &&
            cand.saudiConflictQuarantine &&
            saudiConflict,
        ),
        resolveMethod,
      });
    }
    stages.clubsResolved = clubsResolved;

    const fdEngine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: budgetTransport("football_data"),
    });
    const afEngine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: budgetTransport("api_football"),
    });
    const fd = createFootballDataClient(fdEngine);
    const af = createApiFootballClient(afEngine);

    async function remember(key: string, data: unknown) {
      payloadCache.set(key, data);
      const hash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
      await writeFile(
        join(cacheDir, `${key.replace(/[^\w.-]+/g, "_")}.json`),
        JSON.stringify({ sha256: hash, fetchedAt: new Date().toISOString(), data }),
      );
      return hash;
    }

    // Country cache for nationality inserts
    async function ensureCountryIso2(
      target: typeof primary,
      iso2: string,
      displayName?: string,
    ): Promise<string | null> {
      const existing = await target.sql`
        select id::text from core.countries where iso2 = ${iso2} limit 1
      `;
      if (existing[0]) return String(existing[0].id);
      // Insert via writer
      return withExplicitDb(target.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({ sql: target.sql });
        if (shared.ingestionRecords >= PHASE63B_MAX_RECORDS) return null;
        const merged = {
          iso2,
          iso3: null,
          name: displayName ?? iso2,
        };
        const r = await persistCanonical({
          entityKind: "country",
          merged,
          contentHash: deterministicHash(merged),
          action: "insert",
          providerCode: "manual",
          externalId: `iso2:${iso2}`,
        });
        if (!r.ok) {
          addAction(shared, "reject");
          return null;
        }
        addAction(shared, r.action);
        return r.domainId ?? null;
      });
    }

    type SquadPlayer = {
      externalId: string;
      provider: "football_data" | "api_football";
      fullName: string;
      displayName: string;
      dateOfBirth: string | null;
      nationalityIso2: string | null;
      position: string | null;
      shirtNumber: number | null;
    };
    type SquadCoach = {
      externalId: string;
      provider: "football_data" | "api_football";
      fullName: string;
      displayName: string;
      dateOfBirth: string | null;
      nationalityIso2: string | null;
      role: string;
      startDate: string | null;
      endDate: string | null;
    };

    function parseFdTeam(data: Record<string, unknown>): {
      players: SquadPlayer[];
      coaches: SquadCoach[];
      observationDate: string;
      seasonLabel: string | null;
    } {
      const n0 = performance.now();
      const squad = Array.isArray(data.squad) ? (data.squad as Array<Record<string, unknown>>) : [];
      const players: SquadPlayer[] = [];
      for (const p of squad) {
        const norm = normalizeFootballDataPlayer(p);
        const natRaw = typeof p.nationality === "string" ? p.nationality : null;
        players.push({
          externalId: String(norm.externalId ?? p.id ?? ""),
          provider: "football_data",
          fullName: String(norm.fullName ?? p.name ?? ""),
          displayName: String(norm.displayName ?? p.name ?? ""),
          dateOfBirth: norm.dateOfBirth ? String(norm.dateOfBirth).slice(0, 10) : null,
          nationalityIso2: resolveNationalityIso2(
            (norm.nationalityIso2 && norm.nationalityIso2[0]) || natRaw,
          ),
          position: norm.primaryPositionCode ? String(norm.primaryPositionCode) : null,
          shirtNumber:
            p.shirtNumber != null && Number.isFinite(Number(p.shirtNumber))
              ? Number(p.shirtNumber)
              : null,
        });
      }
      const coaches: SquadCoach[] = [];
      const coach = data.coach as Record<string, unknown> | undefined;
      if (coach?.name || coach?.id) {
        coaches.push({
          externalId: String(coach.id ?? `fd-coach-${data.id}`),
          provider: "football_data",
          fullName: String(coach.name ?? "Unknown coach"),
          displayName: String(coach.name ?? "Unknown coach"),
          dateOfBirth: coach.dateOfBirth
            ? String(coach.dateOfBirth).slice(0, 10)
            : null,
          nationalityIso2: resolveNationalityIso2(
            typeof coach.nationality === "string" ? coach.nationality : null,
          ),
          role: "head_coach",
          startDate: coach.contract && typeof coach.contract === "object"
            ? String((coach.contract as Record<string, unknown>).start ?? "").slice(0, 10) ||
              null
            : null,
          endDate: coach.contract && typeof coach.contract === "object"
            ? String((coach.contract as Record<string, unknown>).until ?? "").slice(0, 10) ||
              null
            : null,
        });
      }
      timing.normalizeMs += performance.now() - n0;
      return {
        players: players.filter((p) => p.externalId && p.fullName),
        coaches,
        observationDate: new Date().toISOString().slice(0, 10),
        seasonLabel: null,
      };
    }

    function parseAfSquad(
      data: Record<string, unknown>,
    ): {
      players: SquadPlayer[];
      coaches: SquadCoach[];
      observationDate: string;
      seasonLabel: string | null;
    } {
      const n0 = performance.now();
      const response = (data.response as Array<Record<string, unknown>> | undefined) ?? [];
      const first = response[0];
      const playersRaw = (first?.players as Array<Record<string, unknown>> | undefined) ?? [];
      const players: SquadPlayer[] = playersRaw.map((p) => {
        const norm = normalizeApiFootballPlayer({ player: p });
        return {
          externalId: String(norm.externalId ?? p.id ?? ""),
          provider: "api_football" as const,
          fullName: String(norm.fullName ?? p.name ?? ""),
          displayName: String(norm.displayName ?? p.name ?? ""),
          dateOfBirth: null,
          nationalityIso2: null,
          position: p.position ? String(p.position) : null,
          shirtNumber:
            p.number != null && Number.isFinite(Number(p.number)) ? Number(p.number) : null,
        };
      });
      timing.normalizeMs += performance.now() - n0;
      return {
        players: players.filter((p) => p.externalId && p.fullName),
        coaches: [],
        observationDate: new Date().toISOString().slice(0, 10),
        seasonLabel: null,
      };
    }

    function parseAfCoaches(data: Record<string, unknown>): SquadCoach[] {
      const response = (data.response as Array<Record<string, unknown>> | undefined) ?? [];
      const out: SquadCoach[] = [];
      for (const row of response) {
        const career = Array.isArray(row.career)
          ? (row.career as Array<Record<string, unknown>>)
          : [];
        const current = career.find((c) => !c.end) ?? career[0];
        out.push({
          externalId: String(row.id ?? ""),
          provider: "api_football",
          fullName: String(row.name ?? "Unknown coach"),
          displayName: String(row.name ?? "Unknown coach"),
          dateOfBirth: row.birth && typeof row.birth === "object"
            ? String((row.birth as Record<string, unknown>).date ?? "").slice(0, 10) || null
            : null,
          nationalityIso2: resolveNationalityIso2(
            typeof row.nationality === "string" ? row.nationality : null,
          ),
          role: "head_coach",
          startDate: current?.start ? String(current.start).slice(0, 10) : null,
          endDate: current?.end ? String(current.end).slice(0, 10) : null,
        });
      }
      return out.filter((c) => c.externalId && c.fullName);
    }

    async function resolveClubOnTarget(
      target: typeof primary,
      club: (typeof clubsResolved)[number],
    ): Promise<{ teamId: string; entityId: string } | null> {
      // Never reuse primary UUIDs on TEST — resolve by slug, then name.
      const bySlug = await target.sql`
        select id::text as id, entity_id::text as entity_id
        from core.teams
        where team_kind = 'club' and slug = ${club.slug}
        limit 1
      `;
      if (bySlug[0]) {
        return { teamId: String(bySlug[0].id), entityId: String(bySlug[0].entity_id) };
      }
      const byName = await target.sql`
        select id::text as id, entity_id::text as entity_id
        from core.teams
        where team_kind = 'club' and name = ${club.name}
        limit 1
      `;
      if (byName[0]) {
        return { teamId: String(byName[0].id), entityId: String(byName[0].entity_id) };
      }
      return null;
    }

    async function persistClubSlice(input: {
      label: "test_rehearsal" | "production";
      target: typeof primary;
      club: (typeof clubsResolved)[number];
      players: SquadPlayer[];
      coaches: SquadCoach[];
      observationDate: string;
      maxPlayers?: number;
    }) {
      const local = emptyCounters();
      const tPersist0 = performance.now();
      const tag = input.label === "test_rehearsal" ? "p63bt" : "p63b";
      const playerLimit = input.maxPlayers ?? input.players.length;
      const players = input.players.slice(0, playerLimit);

      const localClub = await resolveClubOnTarget(input.target, input.club);
      if (!localClub && input.label === "production") {
        return {
          ok: false,
          playersAttempted: 0,
          coachesAttempted: 0,
          batch: {
            insertedPlayers: 0,
            unchanged: 0,
            failed: 0,
            playerIds: [] as string[],
            elapsedMs: 0,
            roundTripsEstimate: 0,
          },
          counters: local,
          observationDate: input.observationDate,
          error: "club_not_found_on_production_target",
        };
      }
      if (!localClub && input.label === "test_rehearsal") {
        stages[`test_club_missing_${input.club.key}`] = {
          note: "TEST DB lacks this club — rehearsing players/coaches only; memberships deferred to production",
        };
      }

      // Prefetch nationalities
      const countryIds = new Map<string, string>();
      for (const p of players) {
        if (p.nationalityIso2 && !countryIds.has(p.nationalityIso2)) {
          const id = await ensureCountryIso2(input.target, p.nationalityIso2);
          if (id) countryIds.set(p.nationalityIso2, id);
        }
      }
      for (const coach of input.coaches) {
        if (coach.nationalityIso2 && !countryIds.has(coach.nationalityIso2)) {
          const id = await ensureCountryIso2(input.target, coach.nationalityIso2);
          if (id) countryIds.set(coach.nationalityIso2, id);
        }
      }

      // Prefetch existing provider mappings for these external ids
      const provider = players[0]?.provider ?? "football_data";
      const externalIds = players.map((p) => p.externalId);
      const existingMaps =
        externalIds.length > 0
          ? await input.target.sql`
              select external_id, canonical_entity_id::text
              from ingestion.external_entity_ids
              where provider_code = ${provider}
                and entity_kind = 'player'
                and external_id = any(${externalIds}::text[])
            `
          : [];
      const mapByExternal = new Map(
        existingMaps.map((r) => [String(r.external_id), String(r.canonical_entity_id)]),
      );

      // Batch insert players (explicit batch path)
      const batchRows = players.map((p) => ({
        fullName: p.fullName,
        displayName: p.displayName,
        slug: `${slugify(p.displayName)}-${p.externalId}`,
        dateOfBirth: p.dateOfBirth,
        nationalityCountryId: p.nationalityIso2
          ? countryIds.get(p.nationalityIso2) ?? null
          : null,
        primaryPositionCode: p.position,
        entityId: mapByExternal.get(p.externalId),
      }));

      const batch = await batchInsertPlayers({ sql: input.target.sql, rows: batchRows });
      local.batchPathExecuted = true;
      local.batchPlayersInserted += batch.insertedPlayers;
      local.sqlStatementsEstimate += batch.roundTripsEstimate;
      shared.batchPathExecuted = true;
      shared.batchPlayersInserted += batch.insertedPlayers;
      shared.sqlStatementsEstimate += batch.roundTripsEstimate;
      local.inserted += batch.insertedPlayers;
      local.unchanged += batch.unchanged;
      local.rejected += batch.failed;
      local.ingestionRecords += players.length;
      shared.inserted += batch.insertedPlayers;
      shared.unchanged += batch.unchanged;
      shared.rejected += batch.failed;
      shared.ingestionRecords += players.length;

      // External mappings + memberships + positions via explicit target
      await withExplicitDb(input.target.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({
          sql: input.target.sql,
        });
        for (let i = 0; i < players.length; i++) {
          const p = players[i]!;
          const playerId = batch.playerIds[i];
          if (!playerId) continue;
          const entityRow = await input.target.sql`
            select entity_id::text from core.players where id = ${playerId}::uuid limit 1
          `;
          const entityId = entityRow[0] ? String(entityRow[0].entity_id) : null;
          if (entityId) {
            const map = await upsertExternalEntityId({
              providerCode: p.provider,
              entityKind: "player",
              externalId: p.externalId,
              canonicalEntityId: entityId,
            });
            if (map.status === "conflicting_mapping") {
              local.conflicts += 1;
              shared.conflicts += 1;
              ambiguous.push({
                kind: "player_external_id",
                provider: p.provider,
                externalId: p.externalId,
                club: input.club.key,
              });
            }
            await writeSourceProvenance({
              canonicalEntityId: entityId,
              recordKind: "player",
              recordId: playerId,
              providerCode: p.provider,
              contentHash: deterministicHash(p),
              payload: { externalId: p.externalId, tag, club: input.club.key },
            });
            local.sqlStatementsEstimate += 2;
            shared.sqlStatementsEstimate += 2;
          }

          // Membership without inventing competition season — observation date as start
          if (localClub && shared.ingestionRecords < PHASE63B_MAX_RECORDS) {
            const membership = {
              playerId,
              teamId: localClub.teamId,
              startDate: input.observationDate,
              shirtNumber: p.shirtNumber,
              role: "player",
              endDate: null,
              competitionSeasonId: null,
            };
            const i0 = performance.now();
            try {
              const m = await persistCanonical({
                entityKind: "player_membership",
                merged: membership,
                contentHash: deterministicHash(membership),
                action: "insert",
              });
              timing.identityMs += performance.now() - i0;
              if (!m.ok) {
                addAction(local, "reject");
                addAction(shared, "reject");
              } else {
                addAction(local, m.action);
                addAction(shared, m.action);
              }
            } catch (err) {
              addAction(local, "reject");
              addAction(shared, "reject");
              stages[`membership_error_${input.club.key}_${p.externalId}`] = {
                message: err instanceof Error ? err.message : String(err),
                target: input.label,
              };
            }
          }
        }

        // Coaches via per-entity writer (small N)
        for (const coach of input.coaches) {
          if (shared.ingestionRecords >= PHASE63B_MAX_RECORDS) break;
          const merged = {
            fullName: coach.fullName,
            displayName: coach.displayName,
            slug: `${slugify(coach.displayName)}-${coach.externalId}`,
            dateOfBirth: coach.dateOfBirth,
            nationalityIso2: coach.nationalityIso2 ? [coach.nationalityIso2] : [],
          };
          const cr = await persistCanonical({
            entityKind: "coach",
            merged,
            contentHash: deterministicHash(merged),
            action: "insert",
          });
          if (!cr.ok || !cr.domainId || !cr.canonicalId) {
            addAction(local, "reject");
            addAction(shared, "reject");
            continue;
          }
          addAction(local, cr.action);
          addAction(shared, cr.action);
          const map = await upsertExternalEntityId({
            providerCode: coach.provider,
            entityKind: "coach",
            externalId: coach.externalId,
            canonicalEntityId: cr.canonicalId,
          });
          if (map.status === "conflicting_mapping") {
            local.conflicts += 1;
            shared.conflicts += 1;
          }
          await writeSourceProvenance({
            canonicalEntityId: cr.canonicalId,
            recordKind: "coach",
            recordId: cr.domainId,
            providerCode: coach.provider,
            contentHash: deterministicHash(merged),
            payload: { externalId: coach.externalId, tag, club: input.club.key },
          });

          // Appointment: only if startDate known and club resolved on this target
          if (coach.startDate && localClub) {
            const appt = {
              coachId: cr.domainId,
              teamId: localClub.teamId,
              role: coach.role,
              startDate: coach.startDate,
              endDate: coach.endDate,
            };
            try {
              const ar = await persistCanonical({
                entityKind: "coach_appointment",
                merged: appt,
                contentHash: deterministicHash(appt),
                action: "insert",
              });
              if (!ar.ok) {
                addAction(local, "reject");
                addAction(shared, "reject");
              } else {
                addAction(local, ar.action);
                addAction(shared, ar.action);
              }
            } catch (err) {
              addAction(local, "reject");
              addAction(shared, "reject");
              stages[`appointment_error_${input.club.key}_${coach.externalId}`] = {
                message: err instanceof Error ? err.message : String(err),
                target: input.label,
              };
            }
          } else {
            // Deferred — undated appointment
            stages[`deferred_appointment_${input.club.key}_${coach.externalId}`] = {
              reason: "missing_start_date",
            };
          }
        }

        if (input.label === "production") {
          await advanceCheckpointAfterCommit({
            workload: `phase63b_${input.club.key}`,
            provider: players[0]?.provider ?? "football_data",
            coverage: {
              cursor: `phase63b:${input.club.key}:${input.observationDate}`,
              datasetVersion: `players=${players.length};coaches=${input.coaches.length}`,
            },
            cursor: `phase63b:${input.club.key}`,
            status: "completed",
          });
        }
      });

      timing.persistMs += performance.now() - tPersist0;
      return {
        ok: batch.failed === 0,
        playersAttempted: players.length,
        coachesAttempted: input.coaches.length,
        batch,
        counters: local,
        observationDate: input.observationDate,
        targetTeamId: localClub?.teamId ?? null,
        membershipsSkippedNoClub: !localClub,
      };
    }

    function resolveAfTeamIdHint(clubKey: string): string | null {
      const cand = CANDIDATE_CLUBS.find((c) => c.key === clubKey);
      if (!cand) return null;
      if ("afTeamIdHint" in cand && cand.afTeamIdHint != null) {
        return String(cand.afTeamIdHint);
      }
      return null;
    }

    function afSquadTeamName(payload: Record<string, unknown>): string | null {
      const response = (payload.response as Array<Record<string, unknown>> | undefined) ?? [];
      const team = response[0]?.team as Record<string, unknown> | undefined;
      return team?.name ? String(team.name) : null;
    }

    function namesCompatible(providerName: string, clubName: string, hints: readonly string[]): boolean {
      const pn = normalizeName(providerName);
      const cn = normalizeName(clubName);
      if (pn === cn || pn.includes(cn) || cn.includes(pn)) return true;
      return hints.some((h) => {
        const hn = normalizeName(h);
        return pn === hn || pn.includes(hn) || hn.includes(pn);
      });
    }

    // Stage A — independent AF capability probes (do not assume teams-plan restrictions)
    {
      const probeClub =
        clubsResolved.find((c) => !c.quarantine && (c.afExternalId || resolveAfTeamIdHint(c.key))) ??
        clubsResolved.find((c) => c.afExternalId || resolveAfTeamIdHint(c.key));
      const probeAfId = probeClub
        ? probeClub.afExternalId ?? resolveAfTeamIdHint(probeClub.key)
        : null;
      if (probeClub && probeAfId && externalRequests < PHASE63B_MAX_EXTERNAL_REQUESTS) {
        const afTeamId = Number(probeAfId);
        const squadProbe = await af.squads(afTeamId);
        if (!squadProbe.ok) {
          failedRequests.push({
            provider: "api_football",
            path: `/players/squads?team=${afTeamId}`,
            message: squadProbe.message,
            stage: "capability_probe",
          });
          if (/plan|subscription|not available|permission/i.test(squadProbe.message)) {
            restricted.push({
              provider: "api_football",
              operation: "squads",
              teamId: String(afTeamId),
              message: squadProbe.message,
              stage: "capability_probe",
            });
          }
          stages.afSquadCapability = { ok: false, message: squadProbe.message, teamId: afTeamId };
        } else {
          const data = squadProbe.data as Record<string, unknown>;
          const errors = data.errors;
          const hasProviderError =
            (Array.isArray(errors) && errors.length > 0) ||
            (errors && typeof errors === "object" && Object.keys(errors as object).length > 0);
          if (hasProviderError || data.message) {
            restricted.push({
              provider: "api_football",
              operation: "squads",
              teamId: String(afTeamId),
              message: String(data.message ?? JSON.stringify(errors)),
              stage: "capability_probe",
              httpOkWithProviderError: true,
            });
            stages.afSquadCapability = {
              ok: false,
              httpOkWithProviderError: true,
              errors,
              message: data.message ?? null,
              teamId: afTeamId,
            };
          } else {
            await remember(`af_squad_${afTeamId}`, data);
            stages.afSquadCapability = {
              ok: true,
              teamId: afTeamId,
              clubKey: probeClub.key,
              responseRows: Array.isArray(data.response) ? data.response.length : 0,
            };
          }
        }

        if (externalRequests < PHASE63B_MAX_EXTERNAL_REQUESTS) {
          const coachProbe = await af.coaches({ team: afTeamId });
          if (!coachProbe.ok) {
            failedRequests.push({
              provider: "api_football",
              path: `/coachs?team=${afTeamId}`,
              message: coachProbe.message,
              stage: "capability_probe",
            });
            if (/plan|subscription|not available|permission/i.test(coachProbe.message)) {
              restricted.push({
                provider: "api_football",
                operation: "coaches",
                teamId: String(afTeamId),
                message: coachProbe.message,
                stage: "capability_probe",
              });
            }
            stages.afCoachCapability = { ok: false, message: coachProbe.message, teamId: afTeamId };
          } else {
            const data = coachProbe.data as Record<string, unknown>;
            const errors = data.errors;
            const hasProviderError =
              (Array.isArray(errors) && errors.length > 0) ||
              (errors && typeof errors === "object" && Object.keys(errors as object).length > 0);
            if (hasProviderError || data.message) {
              restricted.push({
                provider: "api_football",
                operation: "coaches",
                teamId: String(afTeamId),
                message: String(data.message ?? JSON.stringify(errors)),
                stage: "capability_probe",
                httpOkWithProviderError: true,
              });
              stages.afCoachCapability = {
                ok: false,
                httpOkWithProviderError: true,
                errors,
                teamId: afTeamId,
              };
            } else {
              await remember(`af_coach_${afTeamId}`, data);
              stages.afCoachCapability = {
                ok: true,
                teamId: afTeamId,
                clubKey: probeClub.key,
                responseRows: Array.isArray(data.response) ? data.response.length : 0,
              };
            }
          }
        }
      } else {
        stages.afCapabilityProbesSkipped = {
          reason: "no_af_team_id_on_candidates",
        };
      }
    }

    // Club imports — FD preferred while quota remains; AF fallback with name-verified team hints
    let firstClubDone = false;
    let fdQuotaExhausted = false;
    for (const club of clubsResolved) {
      if (externalRequests >= PHASE63B_MAX_EXTERNAL_REQUESTS - 1) {
        perClub[club.key] = { skipped: true, reason: "request_budget" };
        continue;
      }
      if (shared.ingestionRecords >= PHASE63B_MAX_RECORDS - 20) {
        perClub[club.key] = { skipped: true, reason: "record_budget" };
        continue;
      }
      if (club.quarantine) {
        perClub[club.key] = {
          quarantined: true,
          reason: "saudi_competition_conflict_307_open",
          note: "Slice deferred; no AF roster attach while competition mapping conflict unresolved",
        };
        continue;
      }

      let players: SquadPlayer[] = [];
      let coaches: SquadCoach[] = [];
      let observationDate = new Date().toISOString().slice(0, 10);
      let source: string | null = null;

      const cand = CANDIDATE_CLUBS.find((c) => c.key === club.key)!;

      if (
        !fdQuotaExhausted &&
        cand.preferredProvider === "football_data" &&
        club.fdExternalId
      ) {
        const cacheKey = `fd_team_${club.fdExternalId}`;
        let payload = payloadCache.get(cacheKey) as Record<string, unknown> | undefined;
        if (!payload) {
          const res = await fd.team(Number(club.fdExternalId));
          if (!res.ok) {
            failedRequests.push({
              provider: "football_data",
              path: `/teams/${club.fdExternalId}`,
              message: res.message,
            });
            if (/quota exhausted/i.test(res.message)) {
              fdQuotaExhausted = true;
              stages.fdQuotaExhausted = {
                atClub: club.key,
                message: res.message,
                fallback: "api_football_squads_coaches",
              };
            } else if (/403|401|plan|restricted|not available/i.test(res.message)) {
              restricted.push({
                provider: "football_data",
                operation: "team_squad",
                teamId: club.fdExternalId,
                message: res.message,
              });
            }
          } else {
            payload = res.data as Record<string, unknown>;
            if (payload.message && !payload.squad && !payload.id) {
              restricted.push({
                provider: "football_data",
                operation: "team_squad",
                message: String(payload.message),
              });
              payload = undefined;
            } else {
              await remember(cacheKey, payload);
            }
          }
        } else {
          requestLog.push({
            provider: "football_data",
            path: `/teams/${club.fdExternalId}`,
            cacheHit: true,
          });
        }
        if (payload) {
          const parsed = parseFdTeam(payload);
          players = parsed.players;
          coaches = parsed.coaches;
          observationDate = parsed.observationDate;
          source = "football_data.team";
          stages[`capability_fd_team_${club.key}`] = {
            ok: true,
            squadCount: players.length,
            coachCount: coaches.length,
            hasSquadArray: Array.isArray(payload.squad),
          };
        }
      }

      // AF fallback (or primary for AF-preferred clubs)
      if ((!players.length && !coaches.length) || cand.preferredProvider === "api_football") {
        const afTeamId =
          club.afExternalId ?? resolveAfTeamIdHint(club.key);
        if (!afTeamId) {
          perClub[club.key] = {
            skipped: true,
            reason: source ? "empty_after_fd" : "no_af_team_id",
            fdMessage: fdQuotaExhausted ? "fd_quota_exhausted" : null,
          };
          continue;
        }
        const squadKey = `af_squad_${afTeamId}`;
        let squadPayload = payloadCache.get(squadKey) as Record<string, unknown> | undefined;
        if (!squadPayload) {
          if (externalRequests >= PHASE63B_MAX_EXTERNAL_REQUESTS) {
            perClub[club.key] = { skipped: true, reason: "request_budget" };
            continue;
          }
          const res = await af.squads(Number(afTeamId));
          if (!res.ok) {
            failedRequests.push({
              provider: "api_football",
              path: `/players/squads?team=${afTeamId}`,
              message: res.message,
            });
            if (/plan|subscription|not available|permission/i.test(res.message)) {
              restricted.push({
                provider: "api_football",
                operation: "squads",
                teamId: afTeamId,
                message: res.message,
              });
            }
            perClub[club.key] = { ok: false, squadError: res.message };
            continue;
          }
          squadPayload = res.data as Record<string, unknown>;
          await remember(squadKey, squadPayload);
        } else {
          requestLog.push({
            provider: "api_football",
            path: `/players/squads?team=${afTeamId}`,
            cacheHit: true,
          });
        }

        const afName = afSquadTeamName(squadPayload);
        if (
          afName &&
          !namesCompatible(afName, club.name, cand.nameHints)
        ) {
          perClub[club.key] = {
            ok: false,
            reason: "af_team_name_mismatch",
            expected: club.name,
            got: afName,
            afTeamId,
          };
          continue;
        }

        // Persist verified AF club mapping when newly confirmed via name match
        if (!club.afExternalId && afName) {
          await withExplicitDb(primary.db, async () => {
            const map = await upsertExternalEntityId({
              providerCode: "api_football",
              entityKind: "club",
              externalId: afTeamId,
              canonicalEntityId: club.entityId,
            });
            stages[`af_mapping_${club.key}`] = {
              status: map.status,
              externalId: afTeamId,
              verifiedName: afName,
            };
          });
          club.afExternalId = afTeamId;
        }

        const parsed = parseAfSquad(squadPayload);
        players = parsed.players;
        observationDate = parsed.observationDate;
        source = "api_football.squads";
        stages[`capability_af_squad_${club.key}`] = {
          ok: true,
          squadCount: players.length,
          verifiedTeamName: afName,
        };

        if (externalRequests < PHASE63B_MAX_EXTERNAL_REQUESTS) {
          const coachKey = `af_coach_${afTeamId}`;
          let coachPayload = payloadCache.get(coachKey) as Record<string, unknown> | undefined;
          if (!coachPayload) {
            const cres = await af.coaches({ team: Number(afTeamId) });
            if (!cres.ok) {
              failedRequests.push({
                provider: "api_football",
                path: `/coachs?team=${afTeamId}`,
                message: cres.message,
              });
              if (/plan|subscription|not available|permission/i.test(cres.message)) {
                restricted.push({
                  provider: "api_football",
                  operation: "coaches",
                  teamId: afTeamId,
                  message: cres.message,
                });
              }
            } else {
              coachPayload = cres.data as Record<string, unknown>;
              await remember(coachKey, coachPayload);
              coaches = parseAfCoaches(coachPayload);
            }
          } else {
            requestLog.push({
              provider: "api_football",
              path: `/coachs?team=${afTeamId}`,
              cacheHit: true,
            });
            coaches = parseAfCoaches(coachPayload);
          }
        }
      }

      if (!players.length && !coaches.length) {
        perClub[club.key] = {
          ok: false,
          message: "empty_squad_and_coach",
          source,
        };
        continue;
      }

      // Stage B: first club full TEST then prod; later clubs sample TEST then prod
      const testMax = firstClubDone ? Math.min(5, players.length) : players.length;
      const testRes = await persistClubSlice({
        label: "test_rehearsal",
        target: test,
        club,
        players,
        coaches: firstClubDone ? coaches.slice(0, 1) : coaches,
        observationDate,
        maxPlayers: testMax,
      });
      if (!testRes.ok && testRes.batch.failed > 0 && testRes.batch.insertedPlayers === 0) {
        perClub[club.key] = { test: testRes, production: { skipped: true } };
        continue;
      }

      const prodRes = await persistClubSlice({
        label: "production",
        target: primary,
        club,
        players,
        coaches,
        observationDate,
      });
      perClub[club.key] = {
        source,
        observationDate,
        teamId: club.teamId,
        fdExternalId: club.fdExternalId,
        afExternalId: club.afExternalId,
        playersFromProvider: players.length,
        coachesFromProvider: coaches.length,
        test: testRes,
        production: prodRes,
        requestsUsed: externalRequests,
        remainingRequests: PHASE63B_MAX_EXTERNAL_REQUESTS - externalRequests,
        recordsUsed: shared.ingestionRecords,
      };
      firstClubDone = true;
    }

    // Idempotency replay on first successful club using cache
    const replayClubKey = Object.keys(perClub).find((k) => {
      const v = perClub[k] as { production?: { ok?: boolean } };
      return v?.production && "batch" in (v.production as object);
    });
    let idempotency: Record<string, unknown> | null = null;
    if (replayClubKey) {
      const club = clubsResolved.find((c) => c.key === replayClubKey)!;
      const cacheKey = club.fdExternalId
        ? `fd_team_${club.fdExternalId}`
        : club.afExternalId
          ? `af_squad_${club.afExternalId}`
          : null;
      const payload = cacheKey
        ? (payloadCache.get(cacheKey) as Record<string, unknown> | undefined)
        : undefined;
      if (payload) {
        const parsed = club.fdExternalId && cacheKey?.startsWith("fd_")
          ? parseFdTeam(payload)
          : parseAfSquad(payload);
        const beforePlayers = (await dbPeopleSnapshot(primary.sql)).counts.players;
        const replay = await persistClubSlice({
          label: "production",
          target: primary,
          club,
          players: parsed.players.slice(0, 5),
          coaches: [],
          observationDate: parsed.observationDate,
        });
        const afterPlayers = (await dbPeopleSnapshot(primary.sql)).counts.players;
        idempotency = {
          club: replayClubKey,
          sourceCacheKey: cacheKey,
          playerCountBefore: beforePlayers,
          playerCountAfter: afterPlayers,
          playersUnchangedDelta: afterPlayers - beforePlayers,
          replayCounters: replay.counters,
          ok: afterPlayers === beforePlayers,
        };
      }
    }

    const after = await dbPeopleSnapshot(primary.sql);
    const storageGrowth = after.databaseBytes - before.databaseBytes;

    // Backup
    let backup: Record<string, unknown> | null = null;
    if (
      process.env.OWNER_BACKUP_DUMP_APPROVAL === "YES" &&
      process.env.OWNER_BACKUP_UPLOAD_APPROVAL === "YES"
    ) {
      const prepared = await prepareDatabaseBackup({
        connectionString: primary.directUrl,
        label: "phase63b-post-import",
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
        restorePlan:
          "Create new empty DB on phase53-restore-verify (do not overwrite prior restore DBs). Mark recoverable only after isolated restore.",
      };
      await writeFile(
        join(process.cwd(), "docs/ops/phase63b-backup-evidence.json"),
        JSON.stringify(backup, null, 2),
      );
    } else {
      backup = {
        ok: false,
        message:
          "Requires OWNER_BACKUP_DUMP_APPROVAL=YES and OWNER_BACKUP_UPLOAD_APPROVAL=YES",
      };
    }

    const durationMs = performance.now() - wallT0;
    const requestsByProvider: Record<string, number> = {};
    for (const r of requestLog) {
      if (r.cacheHit) continue;
      const p = String(r.provider);
      requestsByProvider[p] = (requestsByProvider[p] ?? 0) + 1;
    }

    const playersInserted = after.counts.players - before.counts.players;
    const coachesInserted = after.counts.coaches - before.counts.coaches;
    const evidence = {
      phase: "6.3b",
      completedAt: new Date().toISOString(),
      approvals: {
        api: "OWNER_PHASE63B_API_OK",
        import: "OWNER_PHASE63B_IMPORT_OK",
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
      budgets: {
        maxRequests: PHASE63B_MAX_EXTERNAL_REQUESTS,
        maxRecords: PHASE63B_MAX_RECORDS,
        maxStorageBytes: PHASE63B_MAX_STORAGE_BYTES,
        requestsUsed: externalRequests,
        requestsRemaining: PHASE63B_MAX_EXTERNAL_REQUESTS - externalRequests,
        recordsUsed: shared.ingestionRecords,
        recordsRemaining: PHASE63B_MAX_RECORDS - shared.ingestionRecords,
        storageGrowthBytes: storageGrowth,
      },
      requestLog,
      requestsByProvider,
      failedRequests,
      restricted,
      ambiguous,
      stages,
      perClub,
      counters: shared,
      idempotency,
      timing: {
        totalDurationMs: durationMs,
        ...timing,
        playersInserted,
        coachesInserted,
        playersPerSecond:
          timing.persistMs > 0
            ? Number((playersInserted / (timing.persistMs / 1000)).toFixed(3))
            : null,
        coachesPerSecond:
          timing.persistMs > 0
            ? Number((coachesInserted / (timing.persistMs / 1000)).toFixed(3))
            : null,
        ingestionRecordsPerSecond:
          durationMs > 0
            ? Number((shared.ingestionRecords / (durationMs / 1000)).toFixed(3))
            : null,
        batchPathExecuted: shared.batchPathExecuted,
        batchPlayersInserted: shared.batchPlayersInserted,
        sqlStatementsEstimate: shared.sqlStatementsEstimate,
      },
      before: before.counts,
      after: after.counts,
      storageBytesBefore: before.databaseBytes,
      storageBytesAfter: after.databaseBytes,
      backup,
      matchesPreserved: after.counts.matches === 380 && after.counts.scored === 380,
    };

    await writeFile(
      join(process.cwd(), "docs/ops/phase63b-import-evidence.json"),
      JSON.stringify(evidence, null, 2),
    );

    console.log(
      JSON.stringify(
        {
          ok:
            after.counts.matches === 380 &&
            after.counts.scored === 380 &&
            after.counts.missing_profiles === 0 &&
            storageGrowth <= PHASE63B_MAX_STORAGE_BYTES &&
            externalRequests <= PHASE63B_MAX_EXTERNAL_REQUESTS &&
            shared.batchPathExecuted,
          externalRequests,
          records: shared.ingestionRecords,
          playersInserted,
          coachesInserted,
          batchPathExecuted: shared.batchPathExecuted,
          storageGrowthBytes: storageGrowth,
          after: after.counts,
          evidence: "docs/ops/phase63b-import-evidence.json",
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
  console.error(e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
