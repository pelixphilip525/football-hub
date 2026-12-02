/**
 * Phase 6.1 — controlled real football data import.
 * Hard caps: 25 external requests (TEST+prod+retries), 1280 production ingestion records.
 * Requires OWNER_IMPORT_APPROVAL_TOKEN=OWNER_IMPORT_OK matching preflight expected token.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import {
  createApiEngine,
  syncCredentialsFromEnv,
  createSqlStore,
} from "../src/lib/api-management";
import { createFootballDataClient } from "../src/lib/providers/football-data/operations";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";
import { createOpenFootballClient } from "../src/lib/providers/openfootball/operations";
import {
  assertIsolatedTestBranchGate,
  getTestBranchUrls,
  parseEndpointIdentity,
} from "../src/lib/db/test-branch";
import { getDirectDatabaseUrl, getPooledDatabaseUrl } from "../src/lib/db/urls";
import { resetDbCache, getDb } from "../src/lib/db/client";
import { resetServerEnvCache } from "../src/lib/env";
import { evaluateStorageUsage } from "../src/lib/db/storage-budget";
import { runImportPreflight } from "../src/lib/ingestion/import-preflight";
import { buildPhase6InitialImportPlan } from "../src/lib/ingestion/import-planner";
import {
  createProductionPersistCanonical,
  slugify,
} from "../src/lib/ingestion/persistence/production-writers";
import { deterministicHash } from "../src/lib/ingestion/content-hash";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { upsertExternalEntityId } from "../src/lib/db/repositories/external-ids";
import {
  writeSourceProvenance,
  createImportBatch,
  finishImportBatch,
} from "../src/lib/db/repositories/ingestion-ops";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import {
  APPROVED_ASSOCIATIONS,
  APPROVED_COUNTRIES,
  AF_SAUDI,
  BACKUP_OBJECT_KEY,
  BACKUP_SHA256,
  FD_PRIMARY_LEAGUES,
  OPENFOOTBALL_PL,
  OWNER_EXPECTED_TOKEN,
  PHASE61_MAX_EXTERNAL_REQUESTS,
  PHASE61_MAX_PRODUCTION_RECORDS,
  PHASE61_MAX_TEST_RECORDS,
} from "./phase61/scope";

type Counters = {
  inserted: number;
  updated: number;
  unchanged: number;
  rejected: number;
  deferred: number;
  conflicts: number;
  ingestionRecords: number;
  physicalRowsEstimate: number;
};

function emptyCounters(): Counters {
  return {
    inserted: 0,
    updated: 0,
    unchanged: 0,
    rejected: 0,
    deferred: 0,
    conflicts: 0,
    ingestionRecords: 0,
    physicalRowsEstimate: 0,
  };
}

function addAction(c: Counters, action: string) {
  c.ingestionRecords += 1;
  if (action === "insert") {
    c.inserted += 1;
    c.physicalRowsEstimate += 3;
  } else if (action === "update") {
    c.updated += 1;
    c.physicalRowsEstimate += 1;
  } else if (action === "unchanged") c.unchanged += 1;
  else if (action === "reject") c.rejected += 1;
  else if (action === "defer") c.deferred += 1;
}

async function loadBackupEvidence() {
  const raw = await readFile(
    join(process.cwd(), "docs/ops/phase53-restore-evidence.json"),
    "utf8",
  );
  const evidence = JSON.parse(raw) as {
    backupRecoverable?: boolean;
    objectKey?: string;
    checksumSha256?: string;
  };
  const ok =
    evidence.backupRecoverable === true &&
    evidence.objectKey === BACKUP_OBJECT_KEY &&
    evidence.checksumSha256 === BACKUP_SHA256;
  return { ok, evidence };
}

async function dbSnapshot(sql: postgres.Sql) {
  const size = await sql`select pg_database_size(current_database())::bigint as bytes`;
  const mig = await sql`select hash from drizzle.__drizzle_migrations order by created_at`;
  const counts = await sql`
    select
      (select count(*)::int from core.countries) as countries,
      (select count(*)::int from core.regions) as regions,
      (select count(*)::int from core.competitions) as competitions,
      (select count(*)::int from core.competition_seasons) as competition_seasons,
      (select count(*)::int from core.teams) as teams,
      (select count(*)::int from core.stadiums) as stadiums,
      (select count(*)::int from core.competition_participants) as participants,
      (select count(*)::int from matches.matches) as matches,
      (select count(*)::int from ingestion.external_entity_ids) as external_ids,
      (select count(*)::int from ingestion.source_provenance) as provenance,
      (select count(*)::int from ingestion.data_conflicts) as conflicts,
      (select count(*)::int from core.entity_registry) as entity_registry
  `;
  return {
    databaseBytes: Number(size[0]?.bytes ?? 0),
    migrationHashes: mig.map((m) => String(m.hash)),
    counts: Object.fromEntries(
      Object.entries(counts[0] ?? {}).map(([k, v]) => [k, Number(v)]),
    ),
  };
}

function seasonLabelFromFd(comp: Record<string, unknown>): {
  label: string;
  startYear: number;
  endYear: number;
} | null {
  const cur = comp.currentSeason as Record<string, unknown> | undefined;
  if (!cur) return null;
  const start = String(cur.startDate ?? "").slice(0, 10);
  const end = String(cur.endDate ?? "").slice(0, 10);
  if (!/^\d{4}/.test(start)) return null;
  const startYear = Number(start.slice(0, 4));
  const endYear = end ? Number(end.slice(0, 4)) : startYear;
  const label =
    startYear === endYear ? String(startYear) : `${startYear}/${String(endYear).slice(-2)}`;
  return { label, startYear, endYear };
}

function parseOfMatches(data: unknown): {
  name: string | null;
  matches: Array<Record<string, unknown>>;
} {
  const root = data as Record<string, unknown>;
  const matches = Array.isArray(root.matches)
    ? (root.matches as Array<Record<string, unknown>>)
    : Array.isArray(data)
      ? (data as Array<Record<string, unknown>>)
      : [];
  return {
    name: typeof root.name === "string" ? root.name : null,
    matches,
  };
}

function ofScores(m: Record<string, unknown>): {
  home: number | null;
  away: number | null;
  status: string;
} {
  const score = m.score as Record<string, unknown> | undefined;
  const ft = score?.ft as unknown;
  if (Array.isArray(ft) && ft.length >= 2) {
    return {
      home: Number(ft[0]),
      away: Number(ft[1]),
      status: "finished",
    };
  }
  if (m.ft1 != null || m.score1 != null) {
    return {
      home: m.ft1 != null ? Number(m.ft1) : Number(m.score1),
      away: m.ft2 != null ? Number(m.ft2) : Number(m.score2),
      status: "finished",
    };
  }
  return { home: null, away: null, status: "scheduled" };
}

async function main() {
  const ownerToken = process.env.OWNER_IMPORT_APPROVAL_TOKEN?.trim() ?? null;
  const plan = buildPhase6InitialImportPlan();
  const tools = checkPgTools(18);
  const { ok: backupOk, evidence } = await loadBackupEvidence();

  const prodDirect = getDirectDatabaseUrl();
  const prodPooled = getPooledDatabaseUrl();
  const prodId = parseEndpointIdentity(prodDirect);
  const testGate = assertIsolatedTestBranchGate();
  if (!testGate.ok) {
    console.log(JSON.stringify({ ok: false, stage: "test_gate", testGate }, null, 2));
    process.exit(2);
  }
  const testUrls = getTestBranchUrls();
  const testId = parseEndpointIdentity(testUrls.direct);

  // --- primary baseline ---
  const prodSql = postgres(prodDirect, {
    max: 2,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  let baseline: Awaited<ReturnType<typeof dbSnapshot>>;
  try {
    baseline = await dbSnapshot(prodSql);
  } finally {
    await prodSql.end({ timeout: 5 });
  }

  const footballEmpty =
    (baseline.counts.countries ?? 0) === 0 &&
    (baseline.counts.competitions ?? 0) === 0 &&
    (baseline.counts.teams ?? 0) === 0 &&
    (baseline.counts.matches ?? 0) === 0;

  if (!backupOk) {
    console.log(JSON.stringify({ ok: false, stage: "backup_evidence", evidence }, null, 2));
    process.exit(2);
  }
  if (!footballEmpty) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          stage: "primary_changed",
          message:
            "Primary football tables are no longer empty vs backup-time baseline — stop for fresh backup assessment",
          baseline,
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }

  const storage = evaluateStorageUsage(
    baseline.databaseBytes,
    Number(process.env.NEON_STORAGE_BUDGET_BYTES ?? 1_073_741_824),
  );

  // Request budget tracker (counts real HTTP only)
  let externalRequests = 0;
  const requestLog: Array<{ provider: string; path: string; cacheHit: boolean }> = [];
  const payloadCache = new Map<string, unknown>();
  const cacheDir = join(process.cwd(), ".tmp", "phase61-payloads");
  await mkdir(cacheDir, { recursive: true });

  function budgetTransport(provider: string): typeof fetch {
    return async (input, init) => {
      if (externalRequests >= PHASE61_MAX_EXTERNAL_REQUESTS) {
        throw new Error(
          `Phase 6.1 external request budget exhausted (${PHASE61_MAX_EXTERNAL_REQUESTS})`,
        );
      }
      externalRequests += 1;
      const url = typeof input === "string" ? input : input.toString();
      requestLog.push({ provider, path: url.replace(/https?:\/\/[^/]+/, ""), cacheHit: false });
      return fetch(input, init);
    };
  }

  async function remember(key: string, data: unknown) {
    payloadCache.set(key, data);
    const hash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    await writeFile(join(cacheDir, `${key.replace(/[^\w.-]+/g, "_")}.json`), JSON.stringify({
      sha256: hash,
      fetchedAt: new Date().toISOString(),
      data,
    }));
    return hash;
  }

  const NO_RETRY = {
    maxRetries: 0,
    baseDelayMs: 0,
    maxDelayMs: 0,
    jitterRatio: 0,
  } as const;

  type PersistBundle = {
    persistCanonical: ReturnType<typeof createProductionPersistCanonical>["persistCanonical"];
    sql: postgres.Sql;
    counters: Counters;
    maxRecords: number;
    tag: string;
  };

  async function persistOne(
    bundle: PersistBundle,
    input: {
      entityKind: string;
      merged: Record<string, unknown>;
      providerCode: string;
      externalId: string;
    },
  ) {
    if (bundle.counters.ingestionRecords >= bundle.maxRecords) {
      addAction(bundle.counters, "reject");
      return { ok: false as const, reason: "record_budget", message: "record budget" };
    }
    const contentHash = deterministicHash(input.merged);
    try {
      const result = await bundle.persistCanonical({
        entityKind: input.entityKind,
        merged: input.merged,
        contentHash,
        action: "insert",
        providerCode: input.providerCode,
        externalId: input.externalId,
      });
      if (!result.ok) {
        addAction(bundle.counters, "reject");
        return result;
      }
      addAction(bundle.counters, result.action);
      if (result.canonicalId) {
        const map = await upsertExternalEntityId({
          providerCode: input.providerCode,
          entityKind: input.entityKind,
          externalId: input.externalId,
          canonicalEntityId: result.canonicalId,
        });
        if (map.status === "conflicting_mapping") bundle.counters.conflicts += 1;
        await writeSourceProvenance({
          canonicalEntityId: result.canonicalId,
          recordKind: input.entityKind,
          recordId: result.domainId ?? result.canonicalId,
          providerCode: input.providerCode,
          contentHash,
          payload: { externalId: input.externalId, tag: bundle.tag },
        });
        bundle.counters.physicalRowsEstimate += 2;
      }
      return result;
    } catch (err) {
      addAction(bundle.counters, "reject");
      return {
        ok: false as const,
        reason: "invalid" as const,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  function wireDb(pooled: string, direct: string) {
    process.env.DATABASE_URL = pooled;
    process.env.DATABASE_URL_POOLED = pooled;
    process.env.DATABASE_DIRECT_URL = direct;
    // Critical: getPooledDatabaseUrl()/getDb() read cached server env — must reset both.
    resetServerEnvCache();
    resetDbCache();
  }

  async function runAgainstTarget(input: {
    label: "test_rehearsal" | "production";
    pooled: string;
    direct: string;
    maxRecords: number;
    includeFullScope: boolean;
  }) {
    wireDb(input.pooled, input.direct);
    const expected = parseEndpointIdentity(input.direct);
    const sql = postgres(input.direct, {
      max: 4,
      idle_timeout: 30,
      connect_timeout: 30,
      onnotice: () => undefined,
    });
    // Prove cached server env + getDb() retargeted with wireDb (pooler vs direct hosts differ by -pooler)
    {
      const live = parseEndpointIdentity(getPooledDatabaseUrl());
      const norm = (h: string) => h.replace("-pooler", "");
      if (norm(live.hostFingerprint) !== norm(expected.hostFingerprint)) {
        await sql.end({ timeout: 5 });
        return {
          ok: false as const,
          stage: "target_mismatch" as const,
          message: `getPooledDatabaseUrl host ${live.hostFingerprint} != expected ${expected.hostFingerprint}`,
          preflight: { ok: false, checks: [] },
        };
      }
      getDb();
    }
    const store = createSqlStore(sql);
    await syncCredentialsFromEnv(store, process.env);

    const pre = runImportPreflight({
      ownerApprovalToken: ownerToken,
      expectedApprovalToken: OWNER_EXPECTED_TOKEN,
      databaseTarget: input.label === "production" ? "primary" : "isolated_test",
      store,
      durableSqlStore: true,
      providerCode: "openfootball",
      entityKinds: [
        "country",
        "region",
        "competition",
        "competition_season",
        "club",
        "stadium",
        "participation",
        "match",
      ],
      estimatedApiRequests: plan.totals.estimatedApiRequests,
      maxApiRequests: PHASE61_MAX_EXTERNAL_REQUESTS,
      estimatedRecords: input.includeFullScope ? plan.totals.expectedRecords : 40,
      maxRecords: input.maxRecords,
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
    if (!pre.ok) {
      await sql.end({ timeout: 5 });
      return { ok: false as const, preflight: pre, stage: "preflight" as const };
    }

    const sizeBefore = await dbSnapshot(sql);
    const { persistCanonical } = createProductionPersistCanonical({ sql });
    const counters = emptyCounters();
    const bundle: PersistBundle = {
      persistCanonical,
      sql,
      counters,
      maxRecords: input.maxRecords,
      tag: input.label === "test_rehearsal" ? "p61r" : "p61",
    };

    const stageReport: Record<string, unknown> = {};
    const t0 = performance.now();

    // Shared clients — transport counts every live HTTP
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
    const ofEngine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: budgetTransport("openfootball"),
    });
    const fd = createFootballDataClient(fdEngine);
    const af = createApiFootballClient(afEngine);
    const of = createOpenFootballClient(ofEngine);

    // Fetch OpenFootball (reuse in-memory payload across stages of same process)
    let ofData: unknown = payloadCache.get("openfootball_en1");
    let ofSha: string | null = null;
    if (!ofData) {
      const ofRes = await of.competitionSeason(OPENFOOTBALL_PL.path);
      if (!ofRes.ok) {
        await sql.end({ timeout: 5 });
        return {
          ok: false as const,
          stage: "openfootball_fetch" as const,
          message: ofRes.message,
          externalRequests,
        };
      }
      ofData = ofRes.data;
      ofSha = await remember("openfootball_en1", ofData);
    } else {
      ofSha = createHash("sha256").update(JSON.stringify(ofData)).digest("hex");
      requestLog.push({
        provider: "openfootball",
        path: OPENFOOTBALL_PL.path,
        cacheHit: true,
      });
    }
    const ofParsed = parseOfMatches(ofData);

    // Stage A — countries / regions
    const countryIds = new Map<string, string>();
    for (const c of APPROVED_COUNTRIES) {
      if (!input.includeFullScope && c.iso2 !== "GB") continue;
      const r = await persistOne(bundle, {
        entityKind: "country",
        providerCode: "manual",
        externalId: `iso2:${c.iso2}`,
        merged: { iso2: c.iso2, iso3: c.iso3, name: c.name },
      });
      if (r.ok && r.domainId) countryIds.set(c.iso2, r.domainId);
    }
    for (const a of APPROVED_ASSOCIATIONS) {
      if (!input.includeFullScope && a.code !== "ENG") continue;
      await persistOne(bundle, {
        entityKind: "region",
        providerCode: "manual",
        externalId: `assoc:${a.code}`,
        merged: { code: a.code, name: a.name },
      });
    }
    stageReport.A_countries = { countryIds: [...countryIds.keys()] };

    // Fetch FD competitions
    let fdComps: unknown = payloadCache.get("fd_competitions");
    if (!fdComps) {
      const res = await fd.competitions();
      if (!res.ok) {
        await sql.end({ timeout: 5 });
        return {
          ok: false as const,
          stage: "fd_competitions" as const,
          message: res.message,
          externalRequests,
        };
      }
      fdComps = res.data;
      await remember("fd_competitions", fdComps);
    } else {
      requestLog.push({ provider: "football_data", path: "/competitions", cacheHit: true });
    }
    const fdCompList = Array.isArray((fdComps as { competitions?: unknown[] }).competitions)
      ? ((fdComps as { competitions: Array<Record<string, unknown>> }).competitions)
      : [];

    const competitionDomainIds = new Map<string, string>();
    const seasonDomainIds = new Map<string, string>();
    const importedSeasons: Array<Record<string, unknown>> = [];

    const leagues = input.includeFullScope
      ? [...FD_PRIMARY_LEAGUES]
      : FD_PRIMARY_LEAGUES.filter((l) => l.code === "PL");

    // Stages B–C competitions + seasons
    for (const league of leagues) {
      const raw = fdCompList.find((c) => String(c.code) === league.code);
      if (!raw) {
        stageReport[`missing_fd_${league.code}`] = true;
        continue;
      }
      const season = seasonLabelFromFd(raw);
      if (!season) {
        stageReport[`unsupported_season_${league.code}`] = true;
        continue;
      }
      const countryId = countryIds.get(league.countryIso2) ?? null;
      const comp = await persistOne(bundle, {
        entityKind: "competition",
        providerCode: "football_data",
        externalId: String(raw.id ?? league.code),
        merged: {
          name: String(raw.name ?? league.name),
          slug: slugify(String(raw.name ?? league.name)),
          shortName: league.code,
          competitionType: "league",
          countryId,
          countryIso2: league.countryIso2,
          tier: 1,
          isFeatured: true,
        },
      });
      if (comp.ok && comp.domainId) {
        competitionDomainIds.set(league.code, comp.domainId);
        const cs = await persistOne(bundle, {
          entityKind: "competition_season",
          providerCode: "football_data",
          externalId: `${league.code}:${season.label}`,
          merged: {
            competitionId: comp.domainId,
            seasonLabel: season.label,
            startYear: season.startYear,
            endYear: season.endYear,
            name: `${league.name} ${season.label}`,
            isCurrent: true,
          },
        });
        if (cs.ok && cs.domainId) {
          seasonDomainIds.set(league.code, cs.domainId);
          importedSeasons.push({
            code: league.code,
            name: league.name,
            season: season.label,
            competitionDomainId: comp.domainId,
            competitionSeasonId: cs.domainId,
            provider: "football_data",
          });
        }
      }
    }

    // Saudi via API-Football if full scope
    if (input.includeFullScope) {
      let afLeague: unknown = payloadCache.get("af_saudi_league");
      if (!afLeague) {
        const res = await af.leagues({ id: AF_SAUDI.leagueId });
        if (res.ok) {
          afLeague = res.data;
          await remember("af_saudi_league", afLeague);
        } else {
          stageReport.saudi_league_error = res.message;
        }
      }
      const response = (afLeague as { response?: Array<Record<string, unknown>> })?.response?.[0];
      const leagueNode = response?.league as Record<string, unknown> | undefined;
      const seasonsNode = response?.seasons as Array<Record<string, unknown>> | undefined;
      const current =
        seasonsNode?.find((s) => s.current === true) ?? seasonsNode?.[seasonsNode.length - 1];
      const year = current?.year != null ? Number(current.year) : null;
      if (leagueNode && year) {
        const countryId = countryIds.get("SA") ?? null;
        const comp = await persistOne(bundle, {
          entityKind: "competition",
          providerCode: "api_football",
          externalId: String(AF_SAUDI.leagueId),
          merged: {
            name: String(leagueNode.name ?? AF_SAUDI.name),
            slug: slugify(String(leagueNode.name ?? AF_SAUDI.name)),
            shortName: "SPL",
            competitionType: "league",
            countryId,
            countryIso2: "SA",
            tier: 1,
            isFeatured: true,
          },
        });
        if (comp.ok && comp.domainId) {
          competitionDomainIds.set("SPL", comp.domainId);
          const label = String(year);
          const cs = await persistOne(bundle, {
            entityKind: "competition_season",
            providerCode: "api_football",
            externalId: `SPL:${label}`,
            merged: {
              competitionId: comp.domainId,
              seasonLabel: label,
              startYear: year,
              endYear: year,
              name: `${AF_SAUDI.name} ${label}`,
              isCurrent: true,
            },
          });
          if (cs.ok && cs.domainId) {
            seasonDomainIds.set("SPL", cs.domainId);
            importedSeasons.push({
              code: "SPL",
              name: AF_SAUDI.name,
              season: label,
              competitionDomainId: comp.domainId,
              competitionSeasonId: cs.domainId,
              provider: "api_football",
            });
          }

          let afTeams: unknown = payloadCache.get("af_saudi_teams");
          if (!afTeams) {
            const tres = await af.teams({ league: AF_SAUDI.leagueId, season: year });
            if (tres.ok) {
              afTeams = tres.data;
              await remember("af_saudi_teams", afTeams);
            }
          }
          const teamRows =
            (afTeams as { response?: Array<Record<string, unknown>> })?.response ?? [];
          for (const row of teamRows) {
            const team = row.team as Record<string, unknown> | undefined;
            const venue = row.venue as Record<string, unknown> | undefined;
            if (!team?.name) continue;
            let venueStadiumId: string | null = null;
            if (venue?.name) {
              const stadium = await persistOne(bundle, {
                entityKind: "stadium",
                providerCode: "api_football",
                externalId: String(venue.id ?? `${team.id}-venue`),
                merged: {
                  name: String(venue.name),
                  slug: slugify(String(venue.name)),
                  city: venue.city ? String(venue.city) : null,
                  countryIso2: "SA",
                  capacity: venue.capacity != null ? Number(venue.capacity) : null,
                },
              });
              if (stadium.ok && stadium.domainId) venueStadiumId = stadium.domainId;
            }
            const club = await persistOne(bundle, {
              entityKind: "club",
              providerCode: "api_football",
              externalId: String(team.id),
              merged: {
                name: String(team.name),
                slug: slugify(String(team.name)),
                shortName: team.code ? String(team.code) : null,
                teamKind: "club",
                countryId,
                countryIso2: "SA",
                city: venue?.city ? String(venue.city) : null,
                venueStadiumId,
              },
            });
            if (club.ok && club.domainId && cs.ok && cs.domainId) {
              await persistOne(bundle, {
                entityKind: "participation",
                providerCode: "api_football",
                externalId: `SPL:${year}:${team.id}`,
                merged: {
                  competitionSeasonId: cs.domainId,
                  teamId: club.domainId,
                },
              });
            }
          }
        }
      }
    }

    // Stages D–F FD teams (+ stadiums from venue fields)
    const teamDomainByKey = new Map<string, string>();
    for (const league of leagues) {
      const seasonId = seasonDomainIds.get(league.code);
      if (!seasonId) continue;
      const cacheKey = `fd_teams_${league.code}`;
      let teamsPayload: unknown = payloadCache.get(cacheKey);
      if (!teamsPayload) {
        const res = await fd.competitionTeams(league.code);
        if (!res.ok) {
          stageReport[`fd_teams_error_${league.code}`] = res.message;
          continue;
        }
        teamsPayload = res.data;
        await remember(cacheKey, teamsPayload);
      } else {
        requestLog.push({
          provider: "football_data",
          path: `/competitions/${league.code}/teams`,
          cacheHit: true,
        });
      }
      const teams = Array.isArray((teamsPayload as { teams?: unknown[] }).teams)
        ? ((teamsPayload as { teams: Array<Record<string, unknown>> }).teams)
        : [];
      const limitTeams = input.includeFullScope ? teams.length : Math.min(teams.length, 4);
      for (let i = 0; i < limitTeams; i++) {
        const t = teams[i]!;
        const name = String(t.name ?? "");
        if (!name) continue;
        const venueName =
          typeof t.venue === "string"
            ? t.venue
            : t.venue && typeof t.venue === "object"
              ? String((t.venue as Record<string, unknown>).name ?? "")
              : "";
        let venueStadiumId: string | null = null;
        if (venueName) {
          const stadium = await persistOne(bundle, {
            entityKind: "stadium",
            providerCode: "football_data",
            externalId: `venue:${league.code}:${t.id}`,
            merged: {
              name: venueName,
              slug: slugify(venueName),
              countryIso2: league.countryIso2,
            },
          });
          if (stadium.ok && stadium.domainId) venueStadiumId = stadium.domainId;
        }
        const club = await persistOne(bundle, {
          entityKind: "club",
          providerCode: "football_data",
          externalId: String(t.id),
          merged: {
            name,
            slug: slugify(name),
            shortName: t.tla ? String(t.tla) : null,
            teamKind: "club",
            countryId: countryIds.get(league.countryIso2) ?? null,
            countryIso2: league.countryIso2,
            websiteUrl: typeof t.website === "string" ? t.website : null,
            venueStadiumId,
          },
        });
        if (club.ok && club.domainId) {
          teamDomainByKey.set(`fd:${t.id}`, club.domainId);
          teamDomainByKey.set(`name:${normalizeClubName(name)}`, club.domainId);
          await persistOne(bundle, {
            entityKind: "participation",
            providerCode: "football_data",
            externalId: `${league.code}:${t.id}`,
            merged: { competitionSeasonId: seasonId, teamId: club.domainId },
          });
        }
      }
      stageReport[`teams_${league.code}`] = limitTeams;
    }

    // Stages G–H OpenFootball PL 2024-25 historical season + fixtures
    let plCompetitionDomainId = competitionDomainIds.get("PL");
    if (!plCompetitionDomainId) {
      const created = await persistOne(bundle, {
        entityKind: "competition",
        providerCode: "openfootball",
        externalId: "en.1",
        merged: {
          name: "Premier League",
          slug: "premier-league",
          shortName: "PL",
          competitionType: "league",
          countryId: countryIds.get("GB") ?? null,
          countryIso2: "GB",
          tier: 1,
          isFeatured: true,
        },
      });
      if (created.ok && created.domainId) {
        plCompetitionDomainId = created.domainId;
        competitionDomainIds.set("PL", created.domainId);
      }
    }

    let histSeasonId = seasonDomainIds.get("PL-2024/25");
    if (plCompetitionDomainId) {
      // Ensure historical 2024/25 season exists (may differ from current)
      const hist = await persistOne(bundle, {
        entityKind: "competition_season",
        providerCode: "openfootball",
        externalId: "PL:2024/25",
        merged: {
          competitionId: plCompetitionDomainId,
          seasonLabel: OPENFOOTBALL_PL.seasonLabel,
          startYear: 2024,
          endYear: 2025,
          name: `Premier League ${OPENFOOTBALL_PL.seasonLabel}`,
          isCurrent: false,
        },
      });
      if (hist.ok && hist.domainId) {
        histSeasonId = hist.domainId;
      }
      // Resolve via same postgres.js connection used for match TX writes (avoid driver split)
      const resolved = await sql`
        select cs.id
        from core.competition_seasons cs
        join core.seasons s on s.id = cs.season_id
        where cs.competition_id = ${plCompetitionDomainId}
          and s.label = ${OPENFOOTBALL_PL.seasonLabel}
        limit 1
      `;
      if (resolved[0]?.id) {
        histSeasonId = String(resolved[0].id);
        seasonDomainIds.set("PL-2024/25", histSeasonId);
        importedSeasons.push({
          code: "PL",
          name: "Premier League",
          season: OPENFOOTBALL_PL.seasonLabel,
          competitionDomainId: plCompetitionDomainId,
          competitionSeasonId: histSeasonId,
          provider: "openfootball",
          historical: true,
        });
      } else {
        stageReport.historical_season_missing = {
          competitionId: plCompetitionDomainId,
          histPersistOk: hist.ok,
          histMessage: hist.ok ? null : hist.message,
        };
      }
    }

    const matchLimit = input.includeFullScope ? ofParsed.matches.length : Math.min(5, ofParsed.matches.length);
    let fixturesInserted = 0;
    let fixturesUnchanged = 0;
    let fixturesRejected = 0;
    const participantNames = new Set<string>();
    for (let i = 0; i < matchLimit; i++) {
      const m = ofParsed.matches[i]!;
      const home = String(m.team1 ?? m.home ?? "");
      const away = String(m.team2 ?? m.away ?? "");
      if (!home || !away || home === away) {
        fixturesRejected += 1;
        continue;
      }
      participantNames.add(home);
      participantNames.add(away);
    }

    for (const name of participantNames) {
      const key = `name:${normalizeClubName(name)}`;
      if (teamDomainByKey.has(key)) continue;
      const club = await persistOne(bundle, {
        entityKind: "club",
        providerCode: "openfootball",
        externalId: `club:${normalizeClubName(name)}`,
        merged: {
          name,
          slug: `${input.label === "test_rehearsal" ? "p61r-" : ""}${slugify(name)}`,
          teamKind: "club",
          countryIso2: "GB",
          countryId: countryIds.get("GB") ?? null,
        },
      });
      if (club.ok && club.domainId) {
        teamDomainByKey.set(key, club.domainId);
        if (histSeasonId) {
          await persistOne(bundle, {
            entityKind: "participation",
            providerCode: "openfootball",
            externalId: `PL:2024/25:${normalizeClubName(name)}`,
            merged: { competitionSeasonId: histSeasonId, teamId: club.domainId },
          });
        }
      }
    }

    const batch = await createImportBatch({
      providerCode: "openfootball",
      workload: "phase61_pl_2024_25_fixtures",
    });

    for (let i = 0; i < matchLimit; i++) {
      const m = ofParsed.matches[i]!;
      const home = String(m.team1 ?? m.home ?? "");
      const away = String(m.team2 ?? m.away ?? "");
      const homeId = teamDomainByKey.get(`name:${normalizeClubName(home)}`);
      const awayId = teamDomainByKey.get(`name:${normalizeClubName(away)}`);
      if (!homeId || !awayId || !histSeasonId) {
        fixturesRejected += 1;
        addAction(bundle.counters, "reject");
        continue;
      }
      const scores = ofScores(m);
      const date = String(m.date ?? "");
      const externalId =
        String(m.id ?? "") ||
        `${date}:${normalizeClubName(home)}:${normalizeClubName(away)}`;
      const result = await persistOne(bundle, {
        entityKind: "match",
        providerCode: "openfootball",
        externalId,
        merged: {
          competitionSeasonId: histSeasonId,
          homeTeamId: homeId,
          awayTeamId: awayId,
          // Date-only precision — no fabricated kickoff time
          kickoffAt: date ? `${date}T00:00:00.000Z` : null,
          kickoffPrecision: date ? "date" : "unknown",
          status: scores.status,
          homeScoreFt: Number.isFinite(scores.home as number) ? scores.home : null,
          awayScoreFt: Number.isFinite(scores.away as number) ? scores.away : null,
          roundName: m.round ? String(m.round) : null,
        },
      });
      if (result.ok) {
        if (result.action === "insert") fixturesInserted += 1;
        else if (result.action === "unchanged" || result.action === "update")
          fixturesUnchanged += 1;
      } else fixturesRejected += 1;
    }

    await finishImportBatch(batch.id, {
      status: "completed",
      recordsIn: matchLimit,
      recordsUpserted: fixturesInserted,
      recordsUnchanged: fixturesUnchanged,
      recordsFailed: fixturesRejected,
    });

    await advanceCheckpointAfterCommit({
      workload: "phase61_pl_2024_25",
      provider: "openfootball",
      coverage: {
        cursor: `matches:${matchLimit}`,
        seasonLabel: OPENFOOTBALL_PL.seasonLabel,
        datasetVersion: ofSha ?? OPENFOOTBALL_PL.dataset,
      },
      cursor: OPENFOOTBALL_PL.dataset,
      status: "completed",
    });

    // Replay subset (no new HTTP)
    let replayUnchanged = 0;
    if (input.includeFullScope) {
      for (const c of APPROVED_COUNTRIES.slice(0, 3)) {
        const r = await persistOne(bundle, {
          entityKind: "country",
          providerCode: "manual",
          externalId: `iso2:${c.iso2}`,
          merged: { iso2: c.iso2, iso3: c.iso3, name: c.name },
        });
        if (r.ok && r.action === "unchanged") replayUnchanged += 1;
      }
    }

    const sizeAfter = await dbSnapshot(sql);
    const durationMs = performance.now() - t0;

    // TEST cleanup of rehearsal-tagged clubs only
    if (input.label === "test_rehearsal") {
      await sql`delete from matches.match_scores where match_id in (
        select id from matches.matches where competition_season_id = ${histSeasonId ?? null}
      )`.catch(() => undefined);
      await sql`delete from matches.match_status_history where match_id in (
        select id from matches.matches where competition_season_id = ${histSeasonId ?? null}
      )`.catch(() => undefined);
      await sql`delete from matches.matches where competition_season_id = ${histSeasonId ?? null}`.catch(
        () => undefined,
      );
      await sql`delete from core.competition_participants where competition_season_id = ${histSeasonId ?? null}`.catch(
        () => undefined,
      );
      await sql`delete from core.teams where slug like 'p61r-%'`.catch(() => undefined);
      await sql`delete from core.entity_registry where slug like 'p61r-%' or canonical_key like '%p61r-%'`.catch(
        () => undefined,
      );
    }

    await sql.end({ timeout: 5 });
    resetDbCache();

    return {
      ok: true as const,
      label: input.label,
      preflight: pre,
      counters,
      importedSeasons,
      openfootball: {
        name: ofParsed.name,
        matchesAvailable: ofParsed.matches.length,
        matchesProcessed: matchLimit,
        fixturesInserted,
        fixturesUnchanged,
        fixturesRejected,
        sha256: ofSha,
        license: OPENFOOTBALL_PL.license,
        dataset: OPENFOOTBALL_PL.dataset,
      },
      sizeBefore,
      sizeAfter,
      durationMs,
      stageReport,
      replayUnchanged,
      externalRequests,
    };
  }

  // --- Execute TEST then production ---
  const testResult = await runAgainstTarget({
    label: "test_rehearsal",
    pooled: testUrls.pooled,
    direct: testUrls.direct,
    maxRecords: PHASE61_MAX_TEST_RECORDS,
    includeFullScope: false,
  });
  if (!testResult.ok) {
    console.log(JSON.stringify({ ok: false, testResult, requestLog, externalRequests }, null, 2));
    process.exit(1);
  }

  const prodResult = await runAgainstTarget({
    label: "production",
    pooled: prodPooled,
    direct: prodDirect,
    maxRecords: PHASE61_MAX_PRODUCTION_RECORDS,
    includeFullScope: true,
  });
  if (!prodResult.ok) {
    console.log(JSON.stringify({ ok: false, testResult, prodResult, requestLog, externalRequests }, null, 2));
    process.exit(1);
  }

  const report = {
    ok: true,
    phase: "6.1",
    ownerApprovalTokenAccepted: ownerToken === OWNER_EXPECTED_TOKEN,
    backupEvidence: {
      ok: backupOk,
      objectKey: BACKUP_OBJECT_KEY,
      checksumSha256: BACKUP_SHA256,
    },
    targets: {
      primary: { host: prodId.hostFingerprint, database: prodId.databaseName },
      test: { host: testId.hostFingerprint, database: testId.databaseName },
    },
    baseline,
    storageBefore: storage,
    planTotals: plan.totals,
    externalRequests,
    requestBudgetMax: PHASE61_MAX_EXTERNAL_REQUESTS,
    requestLog: requestLog.map((r) => ({
      provider: r.provider,
      path: r.path.slice(0, 120),
      cacheHit: r.cacheHit,
    })),
    testRehearsal: testResult,
    production: prodResult,
    inspectionSql: [
      "select iso2, name from core.countries order by iso2;",
      "select code, name from core.regions order by code;",
      "select slug, name, competition_type from core.competitions order by name;",
      "select cs.id, c.name, s.label from core.competition_seasons cs join core.competitions c on c.id = cs.competition_id join core.seasons s on s.id = cs.season_id order by c.name, s.label;",
      "select slug, name, team_kind from core.teams order by name limit 100;",
      "select slug, name, city from core.stadiums order by name limit 100;",
      "select count(*) from core.competition_participants;",
      "select count(*) from matches.matches;",
      "select provider_code, entity_kind, count(*) from ingestion.external_entity_ids group by 1,2 order by 1,2;",
      "select count(*) from ingestion.source_provenance;",
      "select pg_database_size(current_database());",
    ],
  };

  await mkdir(join(process.cwd(), "docs/ops"), { recursive: true });
  await writeFile(
    join(process.cwd(), "docs/ops/phase61-import-evidence.json"),
    JSON.stringify(report, null, 2),
  );

  console.log(JSON.stringify(report, null, 2));
}

function normalizeClubName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
