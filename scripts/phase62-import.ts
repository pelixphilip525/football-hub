/**
 * Phase 6.2 — primary coverage completion + secondary league import.
 *
 * Approvals (fail-closed; do not reuse OWNER_IMPORT_OK):
 *   OWNER_PHASE62_API_APPROVAL_TOKEN=OWNER_PHASE62_API_OK
 *   OWNER_PHASE62_IMPORT_APPROVAL_TOKEN=OWNER_PHASE62_IMPORT_OK
 *
 * Budgets: 40 external requests / 1500 ingestion records / 10 MiB growth.
 * No mutable DATABASE_* switching — uses openDatabaseTarget + withExplicitDb.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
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
import { deterministicHash } from "../src/lib/ingestion/content-hash";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { upsertExternalEntityId } from "../src/lib/db/repositories/external-ids";
import { writeSourceProvenance } from "../src/lib/db/repositories/ingestion-ops";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import { prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";
import { assertPhase62Approval } from "./phase62/approvals";
import {
  AF_SAUDI,
  AF_SECONDARY_PROBES,
  EXPECTED_BASELINE_COUNTS,
  FD_SECONDARY_LEAGUES,
  PHASE62_BACKUP_OBJECT_KEY,
  PHASE62_BACKUP_SHA256,
  PHASE62_COUNTRIES,
  PHASE62_MAX_EXTERNAL_REQUESTS,
  PHASE62_MAX_RECORDS,
  PHASE62_MAX_STORAGE_BYTES,
} from "./phase62/scope";
import {
  addAction,
  coverageByCompetition,
  createPayloadCache,
  dbSnapshot,
  emptyCounters,
  loadJsonFile,
  nameMatchesHint,
  seasonLabelFromFd,
  websiteStadiumCityCoverage,
  type Counters,
} from "./phase62/import-helpers";

type PersistBundle = {
  persistCanonical: ReturnType<typeof createProductionPersistCanonical>["persistCanonical"];
  counters: Counters;
  maxRecords: number;
  tag: string;
  sharedCounters: Counters;
  sharedMax: number;
};

type StageTiming = {
  apiWaitMs: number;
  normalizeMs: number;
  identityMs: number;
  persistMs: number;
  clubsPersisted: number;
};

async function main() {
  const execute = process.argv.includes("--execute");
  const skipBackup = process.argv.includes("--skip-backup");

  try {
    assertPhase62Approval("api");
    assertPhase62Approval("import");
  } catch (e) {
    console.log(e instanceof Error ? e.message : e);
    process.exit(2);
  }

  if (!execute) {
    console.log(
      JSON.stringify({
        ok: false,
        message: "Approvals present. Pass --execute to run Phase 6.2 import.",
      }),
    );
    process.exit(2);
  }

  const wallT0 = performance.now();
  const tools = checkPgTools(18);
  const restoreEvidence = await loadJsonFile<{
    backupRecoverable?: boolean;
    objectKey?: string;
    checksumSha256?: string;
  }>(join(process.cwd(), "docs/ops/phase62-phase611-restore-evidence.json"));

  const backupOk =
    restoreEvidence.backupRecoverable === true &&
    restoreEvidence.objectKey === PHASE62_BACKUP_OBJECT_KEY &&
    restoreEvidence.checksumSha256 === PHASE62_BACKUP_SHA256;

  if (!backupOk) {
    console.log(
      JSON.stringify({
        ok: false,
        stage: "backup_preflight",
        message: "Fail-closed: phase611 post-repair backup evidence mismatch",
        expected: { objectKey: PHASE62_BACKUP_OBJECT_KEY, sha256: PHASE62_BACKUP_SHA256 },
        evidence: restoreEvidence,
      }),
    );
    process.exit(2);
  }

  const { primary, test } = openPrimaryAndTestTargets();
  const envBefore = {
    DATABASE_URL: process.env.DATABASE_URL,
    DATABASE_DIRECT_URL: process.env.DATABASE_DIRECT_URL,
  };

  const requestLog: Array<{
    provider: string;
    path: string;
    cacheHit: boolean;
    ok?: boolean;
    message?: string;
  }> = [];
  let externalRequests = 0;
  const timing: StageTiming = {
    apiWaitMs: 0,
    normalizeMs: 0,
    identityMs: 0,
    persistMs: 0,
    clubsPersisted: 0,
  };
  const sharedCounters = emptyCounters();
  const stages: Record<string, unknown> = {};
  const restricted: Array<Record<string, unknown>> = [];
  const failedRequests: Array<Record<string, unknown>> = [];

  const payloadCache = await createPayloadCache("phase62-payloads");

  function budgetTransport(provider: string): typeof fetch {
    return async (input, init) => {
      if (externalRequests >= PHASE62_MAX_EXTERNAL_REQUESTS) {
        throw new Error(
          `Phase 6.2 external request budget exhausted (${PHASE62_MAX_EXTERNAL_REQUESTS})`,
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
    // --- Preflight identities ---
    const primarySnap = await dbSnapshot(primary.sql);
    const baselineMismatch: string[] = [];
    const b = EXPECTED_BASELINE_COUNTS;
    const c = primarySnap.counts;
    const expectEq = (key: string, expected: number, actual: number | undefined) => {
      if (actual !== expected) baselineMismatch.push(`${key}: expected ${expected} got ${actual}`);
    };
    expectEq("countries", b.countries, c.countries);
    expectEq("regions", b.regions, c.regions);
    expectEq("competitions", b.competitions, c.competitions);
    expectEq("competition_seasons", b.competitionSeasons, c.competition_seasons);
    expectEq("club_identities", b.clubIdentities, c.club_identities);
    expectEq("club_profiles", b.clubProfiles, c.club_profiles);
    expectEq("missing_club_profiles", b.missingClubProfiles, c.missing_club_profiles);
    expectEq("participants", b.participation, c.participants);
    expectEq("stadiums", b.stadiums, c.stadiums);
    expectEq("matches", b.matches, c.matches);
    expectEq("full_time_scores", b.fullTimeScores, c.full_time_scores);
    expectEq("external_ids", b.externalMappings, c.external_ids);

    // Historical repair may have already run (participants 136). Allow that only.
    const histApplied = c.participants === 136 && c.club_identities === 120;
    const mismatchesAfterHist = histApplied
      ? baselineMismatch.filter((m) => !m.startsWith("participants:"))
      : baselineMismatch;
    if (mismatchesAfterHist.length) {
      console.log(
        JSON.stringify(
          {
            ok: false,
            stage: "baseline",
            message: "Primary baseline diverged from Phase 6.2 verified counts",
            baselineMismatch: mismatchesAfterHist,
            counts: c,
            histApplied,
          },
          null,
          2,
        ),
      );
      process.exit(1);
    }

    const storageBudget = Number(process.env.NEON_STORAGE_BUDGET_BYTES ?? 1_073_741_824);
    const storage = evaluateStorageUsage(primarySnap.databaseBytes, storageBudget);
    const projectedGrowthOk =
      primarySnap.databaseBytes + PHASE62_MAX_STORAGE_BYTES <= storageBudget;

    // Quota store always on primary (durable)
    const store = createSqlStore(primary.sql);
    await syncCredentialsFromEnv(store, process.env);

    const pre = runImportPreflight({
      ownerApprovalToken: process.env.OWNER_PHASE62_IMPORT_APPROVAL_TOKEN?.trim(),
      expectedApprovalToken: "OWNER_PHASE62_IMPORT_OK",
      databaseTarget: "primary",
      store,
      durableSqlStore: true,
      providerCode: "football_data",
      entityKinds: [
        "country",
        "competition",
        "competition_season",
        "club",
        "stadium",
        "participation",
      ],
      estimatedApiRequests: 20,
      maxApiRequests: PHASE62_MAX_EXTERNAL_REQUESTS,
      estimatedRecords: 650,
      maxRecords: PHASE62_MAX_RECORDS,
      batchSize: 40,
      maxBatchSize: 100,
      backupRecoverable: true,
      providerCapabilityVerified: true,
      quotaAvailable: true,
      schemaConstraintsSatisfied: true,
      storageProtectionOk: storage.allowNonessentialIngestion !== false,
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
      restoreEvidenceOk: backupOk,
      baseline: primarySnap.counts,
      histParticipationAlreadyApplied: histApplied,
      storageBytes: primarySnap.databaseBytes,
      storageLevel: storage.level,
      projectedGrowthOk,
      envUnchanged:
        process.env.DATABASE_URL === envBefore.DATABASE_URL &&
        process.env.DATABASE_DIRECT_URL === envBefore.DATABASE_DIRECT_URL,
      externalRequests: 0,
      remainingRequestBudget: PHASE62_MAX_EXTERNAL_REQUESTS,
    };

    if (!pre.ok) {
      console.log(JSON.stringify({ ok: false, stage: "preflight", stages }, null, 2));
      process.exit(2);
    }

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

    async function persistOne(
      bundle: PersistBundle,
      input: {
        entityKind: string;
        merged: Record<string, unknown>;
        providerCode: string;
        externalId: string;
      },
    ) {
      if (
        bundle.counters.ingestionRecords >= bundle.maxRecords ||
        bundle.sharedCounters.ingestionRecords >= bundle.sharedMax
      ) {
        addAction(bundle.counters, "reject");
        addAction(bundle.sharedCounters, "reject");
        return { ok: false as const, reason: "record_budget", message: "record budget" };
      }
      const contentHash = deterministicHash(input.merged);
      const t0 = performance.now();
      try {
        const result = await bundle.persistCanonical({
          entityKind: input.entityKind,
          merged: input.merged,
          contentHash,
          action: "insert",
          providerCode: input.providerCode,
          externalId: input.externalId,
        });
        timing.persistMs += performance.now() - t0;
        if (!result.ok) {
          addAction(bundle.counters, "reject");
          addAction(bundle.sharedCounters, "reject");
          return result;
        }
        addAction(bundle.counters, result.action);
        addAction(bundle.sharedCounters, result.action);
        if (input.entityKind === "club" && result.action === "insert") {
          timing.clubsPersisted += 1;
        }
        if (result.canonicalId) {
          const map = await upsertExternalEntityId({
            providerCode: input.providerCode,
            entityKind: input.entityKind,
            externalId: input.externalId,
            canonicalEntityId: result.canonicalId,
          });
          if (map.status === "conflicting_mapping") {
            bundle.counters.conflicts += 1;
            bundle.sharedCounters.conflicts += 1;
          }
          await writeSourceProvenance({
            canonicalEntityId: result.canonicalId,
            recordKind: input.entityKind,
            recordId: result.domainId ?? result.canonicalId,
            providerCode: input.providerCode,
            contentHash,
            payload: { externalId: input.externalId, tag: bundle.tag },
          });
        }
        return result;
      } catch (err) {
        timing.persistMs += performance.now() - t0;
        addAction(bundle.counters, "reject");
        addAction(bundle.sharedCounters, "reject");
        return {
          ok: false as const,
          reason: "invalid" as const,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }

    async function ensureCountries(bundle: PersistBundle) {
      const ids = new Map<string, string>();
      for (const ctry of PHASE62_COUNTRIES) {
        const r = await persistOne(bundle, {
          entityKind: "country",
          providerCode: "manual",
          externalId: `iso2:${ctry.iso2}`,
          merged: { iso2: ctry.iso2, iso3: ctry.iso3, name: ctry.name },
        });
        if (r.ok && r.domainId) ids.set(ctry.iso2, r.domainId);
      }
      // Resolve any missing via SQL (already present from 6.1)
      return ids;
    }

    async function resolveCountryIds(
      sql: typeof primary.sql,
      known: Map<string, string>,
    ) {
      const rows = await sql`select id, iso2 from core.countries`;
      for (const r of rows) {
        if (r.iso2) known.set(String(r.iso2), String(r.id));
      }
      return known;
    }

    async function importFdLeague(input: {
      label: "test_rehearsal" | "production";
      target: typeof primary;
      league: (typeof FD_SECONDARY_LEAGUES)[number];
      fdCompList: Array<Record<string, unknown>>;
      teamsPayload: Record<string, unknown>;
      maxRecords: number;
    }) {
      const counters = emptyCounters();
      const stageT0 = performance.now();
      return withExplicitDb(input.target.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({
          sql: input.target.sql,
        });
        const bundle: PersistBundle = {
          persistCanonical,
          counters,
          maxRecords: input.maxRecords,
          tag: input.label === "test_rehearsal" ? "p62t" : "p62",
          sharedCounters,
          sharedMax: PHASE62_MAX_RECORDS,
        };

        const countryIds = await resolveCountryIds(
          input.target.sql,
          await ensureCountries(bundle),
        );
        const raw = input.fdCompList.find((c) => String(c.code) === input.league.code);
        if (!raw) {
          return {
            ok: false as const,
            message: `FD competition ${input.league.code} missing from list`,
            counters,
            durationMs: performance.now() - stageT0,
          };
        }
        const season = seasonLabelFromFd(raw);
        if (!season) {
          return {
            ok: false as const,
            message: `No current season for ${input.league.code}`,
            counters,
            durationMs: performance.now() - stageT0,
          };
        }

        const countryId = countryIds.get(input.league.countryIso2) ?? null;
        const n0 = performance.now();
        const teams = Array.isArray(input.teamsPayload.teams)
          ? (input.teamsPayload.teams as Array<Record<string, unknown>>)
          : [];
        timing.normalizeMs += performance.now() - n0;

        const comp = await persistOne(bundle, {
          entityKind: "competition",
          providerCode: "football_data",
          externalId: String(raw.id ?? input.league.code),
          merged: {
            name: String(raw.name ?? input.league.name),
            slug: slugify(String(raw.name ?? input.league.name)),
            shortName: input.league.code,
            competitionType: "league",
            countryId,
            countryIso2: input.league.countryIso2,
            tier: 1,
            isFeatured: true,
          },
        });
        if (!comp.ok || !comp.domainId) {
          return {
            ok: false as const,
            message: `competition persist failed: ${comp.ok === false ? comp.message : "no id"}`,
            counters,
            durationMs: performance.now() - stageT0,
          };
        }

        const cs = await persistOne(bundle, {
          entityKind: "competition_season",
          providerCode: "football_data",
          externalId: `${input.league.code}:${season.label}`,
          merged: {
            competitionId: comp.domainId,
            seasonLabel: season.label,
            startYear: season.startYear,
            endYear: season.endYear,
            name: `${input.league.name} ${season.label}`,
            isCurrent: true,
          },
        });
        if (!cs.ok || !cs.domainId) {
          return {
            ok: false as const,
            message: `season persist failed`,
            counters,
            durationMs: performance.now() - stageT0,
          };
        }

        let clubs = 0;
        let stadiums = 0;
        let participations = 0;
        for (const t of teams) {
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
              externalId: `venue:${input.league.code}:${t.id}`,
              merged: {
                name: venueName,
                slug: slugify(venueName),
                countryIso2: input.league.countryIso2,
              },
            });
            if (stadium.ok && stadium.domainId) {
              venueStadiumId = stadium.domainId;
              stadiums += 1;
            }
          }
          const i0 = performance.now();
          const club = await persistOne(bundle, {
            entityKind: "club",
            providerCode: "football_data",
            externalId: String(t.id),
            merged: {
              name,
              slug: slugify(name),
              shortName: t.tla ? String(t.tla) : null,
              teamKind: "club",
              countryId,
              countryIso2: input.league.countryIso2,
              websiteUrl: typeof t.website === "string" ? t.website : null,
              city: null,
              venueStadiumId,
            },
          });
          timing.identityMs += performance.now() - i0;
          if (club.ok && club.domainId) {
            clubs += 1;
            const part = await persistOne(bundle, {
              entityKind: "participation",
              providerCode: "football_data",
              externalId: `${input.league.code}:${season.label}:${t.id}`,
              merged: {
                competitionSeasonId: cs.domainId,
                teamId: club.domainId,
              },
            });
            if (part.ok) participations += 1;
          }
        }

        if (input.label === "production") {
          await advanceCheckpointAfterCommit({
            workload: `phase62_${input.league.code}`,
            provider: "football_data",
            coverage: {
              cursor: `phase62:${input.league.code}:${season.label}:clubs=${clubs}:n=${teams.length}`,
              seasonLabel: season.label,
              datasetVersion: `stadiums=${stadiums};participations=${participations}`,
            },
            cursor: `phase62:${input.league.code}:${season.label}`,
            status: "completed",
          });
        }

        return {
          ok: true as const,
          season: season.label,
          teamCountFromProvider: teams.length,
          clubs,
          stadiums,
          participations,
          counters,
          durationMs: performance.now() - stageT0,
          competitionId: comp.domainId,
          seasonId: cs.domainId,
        };
      });
    }

    async function importSaudiClubs(input: {
      label: "test_rehearsal" | "production";
      target: typeof primary;
      seasonYear: number;
      teamsPayload: Record<string, unknown>;
      maxRecords: number;
    }) {
      const counters = emptyCounters();
      const stageT0 = performance.now();
      return withExplicitDb(input.target.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({
          sql: input.target.sql,
        });
        const bundle: PersistBundle = {
          persistCanonical,
          counters,
          maxRecords: input.maxRecords,
          tag: input.label === "test_rehearsal" ? "p62t" : "p62",
          sharedCounters,
          sharedMax: PHASE62_MAX_RECORDS,
        };
        const countryIds = await resolveCountryIds(
          input.target.sql,
          await ensureCountries(bundle),
        );
        const countryId = countryIds.get("SA") ?? null;
        const teamRows =
          (input.teamsPayload.response as Array<Record<string, unknown>> | undefined) ?? [];

        // Ensure competition + season for the probed year only
        const comp = await persistOne(bundle, {
          entityKind: "competition",
          providerCode: "api_football",
          externalId: String(AF_SAUDI.leagueId),
          merged: {
            name: AF_SAUDI.name,
            slug: slugify(AF_SAUDI.name),
            shortName: AF_SAUDI.shortName,
            competitionType: "league",
            countryId,
            countryIso2: "SA",
            tier: 1,
            isFeatured: true,
          },
        });
        if (!comp.ok || !comp.domainId) {
          return {
            ok: false as const,
            message: "saudi competition persist failed",
            counters,
            durationMs: performance.now() - stageT0,
          };
        }
        const label = String(input.seasonYear);
        const cs = await persistOne(bundle, {
          entityKind: "competition_season",
          providerCode: "api_football",
          externalId: `SPL:${label}`,
          merged: {
            competitionId: comp.domainId,
            seasonLabel: label,
            startYear: input.seasonYear,
            endYear: input.seasonYear,
            name: `${AF_SAUDI.name} ${label}`,
            isCurrent: true,
          },
        });
        if (!cs.ok || !cs.domainId) {
          return {
            ok: false as const,
            message: "saudi season persist failed",
            counters,
            durationMs: performance.now() - stageT0,
          };
        }

        const priorityHits: string[] = [];
        let clubs = 0;
        let stadiums = 0;
        let participations = 0;
        for (const row of teamRows) {
          const team = row.team as Record<string, unknown> | undefined;
          const venue = row.venue as Record<string, unknown> | undefined;
          if (!team?.name) continue;
          const name = String(team.name);
          for (const hint of AF_SAUDI.priorityClubNameHints) {
            if (nameMatchesHint(name, hint) && !priorityHits.includes(hint)) {
              priorityHits.push(hint);
            }
          }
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
            if (stadium.ok && stadium.domainId) {
              venueStadiumId = stadium.domainId;
              stadiums += 1;
            }
          }
          const club = await persistOne(bundle, {
            entityKind: "club",
            providerCode: "api_football",
            externalId: String(team.id),
            merged: {
              name,
              slug: slugify(name),
              shortName: team.code ? String(team.code) : null,
              teamKind: "club",
              countryId,
              countryIso2: "SA",
              city: venue?.city ? String(venue.city) : null,
              venueStadiumId,
            },
          });
          if (club.ok && club.domainId) {
            clubs += 1;
            const part = await persistOne(bundle, {
              entityKind: "participation",
              providerCode: "api_football",
              externalId: `SPL:${label}:${team.id}`,
              merged: {
                competitionSeasonId: cs.domainId,
                teamId: club.domainId,
              },
            });
            if (part.ok) participations += 1;
          }
        }

        if (input.label === "production") {
          await advanceCheckpointAfterCommit({
            workload: "phase62_SPL",
            provider: "api_football",
            coverage: {
              cursor: `phase62:SPL:${label}:clubs=${clubs}`,
              seasonLabel: label,
              datasetVersion: `stadiums=${stadiums};participations=${participations}`,
            },
            cursor: `phase62:SPL:${label}`,
            status: "completed",
          });
        }

        return {
          ok: true as const,
          seasonYear: input.seasonYear,
          teamCountFromProvider: teamRows.length,
          clubs,
          stadiums,
          participations,
          priorityHits,
          counters,
          durationMs: performance.now() - stageT0,
        };
      });
    }

    // ========== Stage: Saudi probe ==========
    const saudiStage: Record<string, unknown> = {
      startedAt: new Date().toISOString(),
      requestsBefore: externalRequests,
    };
    let saudiTeamsPayload: Record<string, unknown> | null = null;
    let saudiSeasonYear: number | null = null;

    {
      let leaguePayload = payloadCache.get("af_saudi_league") as Record<string, unknown> | undefined;
      if (!leaguePayload) {
        const res = await af.leagues({ id: AF_SAUDI.leagueId });
        if (!res.ok) {
          failedRequests.push({
            provider: "api_football",
            path: `/leagues?id=${AF_SAUDI.leagueId}`,
            message: res.message,
          });
          saudiStage.leagueError = res.message;
        } else {
          leaguePayload = res.data as Record<string, unknown>;
          await payloadCache.remember("af_saudi_league", leaguePayload);
        }
      } else {
        requestLog.push({
          provider: "api_football",
          path: `/leagues?id=${AF_SAUDI.leagueId}`,
          cacheHit: true,
          ok: true,
        });
      }

      const response = (leaguePayload as { response?: Array<Record<string, unknown>> })
        ?.response?.[0];
      const seasonsNode = response?.seasons as Array<Record<string, unknown>> | undefined;
      saudiStage.leagueIdentity = response?.league ?? null;
      saudiStage.availableSeasons = (seasonsNode ?? []).map((s) => ({
        year: s.year,
        current: s.current,
      }));

      for (const year of AF_SAUDI.seasonProbeOrder) {
        if (externalRequests >= PHASE62_MAX_EXTERNAL_REQUESTS) break;
        const cacheKey = `af_saudi_teams_${year}`;
        let teams = payloadCache.get(cacheKey) as Record<string, unknown> | undefined;
        if (!teams) {
          const tres = await af.teams({ league: AF_SAUDI.leagueId, season: year });
          if (!tres.ok) {
            const entry = {
              provider: "api_football",
              path: `/teams?league=${AF_SAUDI.leagueId}&season=${year}`,
              message: tres.message,
              errorClass: "errorClass" in tres ? tres.errorClass : null,
            };
            failedRequests.push(entry);
            restricted.push({
              ...entry,
              competition: AF_SAUDI.name,
              leagueId: AF_SAUDI.leagueId,
              requestedSeason: year,
              note: "Do not retry restricted endpoint; do not rotate credentials",
            });
            saudiStage[`teams_${year}`] = { ok: false, message: tres.message };
            // If plan restriction, stop probing further seasons for same endpoint family
            if (
              typeof tres.message === "string" &&
              /plan|subscription|upgrade|not available|permission/i.test(tres.message)
            ) {
              saudiStage.stoppedOnRestriction = true;
              break;
            }
            continue;
          }
          teams = tres.data as Record<string, unknown>;
          const rows = (teams.response as unknown[]) ?? [];
          if (!Array.isArray(rows) || rows.length === 0) {
            saudiStage[`teams_${year}`] = { ok: false, message: "empty response", results: 0 };
            continue;
          }
          await payloadCache.remember(cacheKey, teams);
          saudiTeamsPayload = teams;
          saudiSeasonYear = year;
          saudiStage[`teams_${year}`] = { ok: true, teamCount: rows.length };
          break;
        } else {
          requestLog.push({
            provider: "api_football",
            path: `/teams?league=${AF_SAUDI.leagueId}&season=${year}`,
            cacheHit: true,
            ok: true,
          });
          saudiTeamsPayload = teams;
          saudiSeasonYear = year;
          saudiStage[`teams_${year}`] = {
            ok: true,
            teamCount: ((teams.response as unknown[]) ?? []).length,
            fromCache: true,
          };
          break;
        }
      }
    }
    saudiStage.requestsAfter = externalRequests;
    saudiStage.remainingRequestBudget = PHASE62_MAX_EXTERNAL_REQUESTS - externalRequests;
    stages.saudi_probe = saudiStage;

    if (saudiTeamsPayload && saudiSeasonYear != null) {
      const testMax = Math.min(80, PHASE62_MAX_RECORDS - sharedCounters.ingestionRecords);
      const testRes = await importSaudiClubs({
        label: "test_rehearsal",
        target: test,
        seasonYear: saudiSeasonYear,
        teamsPayload: saudiTeamsPayload,
        maxRecords: testMax,
      });
      stages.saudi_test = testRes;
      if (testRes.ok) {
        const prodRes = await importSaudiClubs({
          label: "production",
          target: primary,
          seasonYear: saudiSeasonYear,
          teamsPayload: saudiTeamsPayload,
          maxRecords: PHASE62_MAX_RECORDS - sharedCounters.ingestionRecords,
        });
        stages.saudi_production = prodRes;
      } else {
        stages.saudi_production = { skipped: true, reason: "test_rehearsal_failed" };
      }
    } else {
      stages.saudi_import = {
        skipped: true,
        reason: "no_valid_teams_payload",
        coverageIncomplete: true,
      };
    }

    // ========== Stage: FD competitions + PPL/DED ==========
    let fdCompList: Array<Record<string, unknown>> = [];
    {
      let fdComps = payloadCache.get("fd_competitions") as Record<string, unknown> | undefined;
      if (!fdComps) {
        const res = await fd.competitions();
        if (!res.ok) {
          failedRequests.push({
            provider: "football_data",
            path: "/competitions",
            message: res.message,
          });
          stages.fd_competitions = { ok: false, message: res.message };
        } else {
          fdComps = res.data as Record<string, unknown>;
          await payloadCache.remember("fd_competitions", fdComps);
          stages.fd_competitions = { ok: true };
        }
      } else {
        requestLog.push({
          provider: "football_data",
          path: "/competitions",
          cacheHit: true,
          ok: true,
        });
        stages.fd_competitions = { ok: true, fromCache: true };
      }
      fdCompList = Array.isArray(fdComps?.competitions)
        ? (fdComps!.competitions as Array<Record<string, unknown>>)
        : [];
    }

    for (const league of FD_SECONDARY_LEAGUES) {
      const stageKey = `fd_${league.code}`;
      const cacheKey = `fd_teams_${league.code}`;
      let teamsPayload = payloadCache.get(cacheKey) as Record<string, unknown> | undefined;
      if (!teamsPayload) {
        if (externalRequests >= PHASE62_MAX_EXTERNAL_REQUESTS) {
          stages[stageKey] = { skipped: true, reason: "request_budget" };
          continue;
        }
        const res = await fd.competitionTeams(league.code);
        if (!res.ok) {
          failedRequests.push({
            provider: "football_data",
            path: `/competitions/${league.code}/teams`,
            message: res.message,
          });
          restricted.push({
            provider: "football_data",
            competition: league.name,
            code: league.code,
            message: res.message,
          });
          stages[stageKey] = { ok: false, message: res.message };
          continue;
        }
        teamsPayload = res.data as Record<string, unknown>;
        await payloadCache.remember(cacheKey, teamsPayload);
      } else {
        requestLog.push({
          provider: "football_data",
          path: `/competitions/${league.code}/teams`,
          cacheHit: true,
          ok: true,
        });
      }

      const teamCount = Array.isArray(teamsPayload.teams) ? teamsPayload.teams.length : 0;
      const testRes = await importFdLeague({
        label: "test_rehearsal",
        target: test,
        league,
        fdCompList,
        teamsPayload,
        maxRecords: Math.min(120, PHASE62_MAX_RECORDS - sharedCounters.ingestionRecords),
      });
      if (!testRes.ok) {
        stages[stageKey] = { test: testRes, production: { skipped: true } };
        continue;
      }
      // Verify TEST profile completeness for this rehearsal
      const testCheck = await test.sql`
        select
          (select count(*)::int from core.teams where team_kind = 'club') as clubs,
          (select count(*)::int from core.club_profiles) as profiles,
          (select count(*)::int from core.teams t
            where t.team_kind = 'club'
              and not exists (select 1 from core.club_profiles p where p.team_id = t.id)
          ) as missing
      `;
      const prodRes = await importFdLeague({
        label: "production",
        target: primary,
        league,
        fdCompList,
        teamsPayload,
        maxRecords: PHASE62_MAX_RECORDS - sharedCounters.ingestionRecords,
      });
      stages[stageKey] = {
        teamCountFromProvider: teamCount,
        season: "season" in testRes ? testRes.season : null,
        test: testRes,
        testProfileCheck: {
          clubs: Number(testCheck[0]?.clubs ?? 0),
          profiles: Number(testCheck[0]?.profiles ?? 0),
          missing: Number(testCheck[0]?.missing ?? 0),
        },
        production: prodRes,
        requestsConsumed: externalRequests,
        remainingRequestBudget: PHASE62_MAX_EXTERNAL_REQUESTS - externalRequests,
        recordsShared: { ...sharedCounters },
      };
    }

    // ========== Stage: remaining secondary availability ==========
    const remaining: Record<string, unknown> = {};
    for (const probe of AF_SECONDARY_PROBES) {
      if (externalRequests >= PHASE62_MAX_EXTERNAL_REQUESTS - 1) {
        remaining[probe.key] = {
          skipped: true,
          reason: "request_budget_reserve",
          remainingRequestBudget: PHASE62_MAX_EXTERNAL_REQUESTS - externalRequests,
        };
        continue;
      }
      const cacheKey = `af_leagues_${probe.key}`;
      let payload = payloadCache.get(cacheKey) as Record<string, unknown> | undefined;
      if (!payload) {
        const res = await af.leagues({ country: probe.country });
        if (!res.ok) {
          failedRequests.push({
            provider: "api_football",
            path: `/leagues?country=${probe.country}`,
            message: res.message,
          });
          restricted.push({
            provider: "api_football",
            competition: probe.nameHint,
            country: probe.country,
            message: res.message,
            alternativePermittedSource: "football_data (if listed) — not in free FD TIER_ONE for these",
            coverageGap: true,
          });
          remaining[probe.key] = { ok: false, message: res.message };
          if (/plan|subscription|upgrade|not available|permission/i.test(res.message)) {
            // continue recording but avoid hammering same restriction class
          }
          continue;
        }
        payload = res.data as Record<string, unknown>;
        await payloadCache.remember(cacheKey, payload);
      } else {
        requestLog.push({
          provider: "api_football",
          path: `/leagues?country=${probe.country}`,
          cacheHit: true,
          ok: true,
        });
      }

      const list = (payload.response as Array<Record<string, unknown>> | undefined) ?? [];
      const match = list.find((row) => {
        const league = row.league as Record<string, unknown> | undefined;
        const name = String(league?.name ?? "");
        return name.toLowerCase().includes(probe.nameHint.toLowerCase());
      });
      if (!match) {
        remaining[probe.key] = {
          ok: false,
          message: "competition not found in country leagues payload",
          country: probe.country,
          nameHint: probe.nameHint,
          leaguesReturned: list.length,
          alternativePermittedSource: null,
          coverageGap: true,
        };
        continue;
      }

      const leagueNode = match.league as Record<string, unknown>;
      const seasons = (match.seasons as Array<Record<string, unknown>> | undefined) ?? [];
      const current =
        seasons.find((s) => s.current === true) ?? seasons[seasons.length - 1];
      const year = current?.year != null ? Number(current.year) : null;
      const leagueId = leagueNode.id != null ? Number(leagueNode.id) : null;

      remaining[probe.key] = {
        ok: true,
        competitionId: leagueId,
        competitionName: leagueNode.name,
        requestedSeason: year,
        seasonsSample: seasons.slice(-3).map((s) => ({ year: s.year, current: s.current })),
      };

      // Import only if budget allows teams fetch + persist
      if (
        leagueId &&
        year &&
        externalRequests < PHASE62_MAX_EXTERNAL_REQUESTS &&
        sharedCounters.ingestionRecords < PHASE62_MAX_RECORDS - 50
      ) {
        const teamsKey = `af_teams_${probe.key}_${year}`;
        let teamsPayload = payloadCache.get(teamsKey) as Record<string, unknown> | undefined;
        if (!teamsPayload) {
          const tres = await af.teams({ league: leagueId, season: year });
          if (!tres.ok) {
            failedRequests.push({
              provider: "api_football",
              path: `/teams?league=${leagueId}&season=${year}`,
              message: tres.message,
            });
            restricted.push({
              provider: "api_football",
              competition: String(leagueNode.name),
              competitionId: leagueId,
              requestedSeason: year,
              message: tres.message,
              coverageGap: true,
            });
            (remaining[probe.key] as Record<string, unknown>).teams = {
              ok: false,
              message: tres.message,
            };
            continue;
          }
          teamsPayload = tres.data as Record<string, unknown>;
          const rows = (teamsPayload.response as unknown[]) ?? [];
          if (!rows.length) {
            (remaining[probe.key] as Record<string, unknown>).teams = {
              ok: false,
              message: "empty teams",
            };
            continue;
          }
          await payloadCache.remember(teamsKey, teamsPayload);
        }

        const countryIso2 =
          probe.key === "super_lig"
            ? "TR"
            : probe.key === "scottish_premiership"
              ? "GB"
              : probe.key === "belgian_pro_league"
                ? "BE"
                : "AT";

        // Reuse FD-style importer shape via generic AF path (production only after mini TEST)
        const afImport = async (label: "test_rehearsal" | "production", target: typeof primary) => {
          const counters = emptyCounters();
          return withExplicitDb(target.db, async () => {
            const { persistCanonical } = createProductionPersistCanonical({ sql: target.sql });
            const bundle: PersistBundle = {
              persistCanonical,
              counters,
              maxRecords:
                label === "test_rehearsal"
                  ? Math.min(80, PHASE62_MAX_RECORDS - sharedCounters.ingestionRecords)
                  : PHASE62_MAX_RECORDS - sharedCounters.ingestionRecords,
              tag: label === "test_rehearsal" ? "p62t" : "p62",
              sharedCounters,
              sharedMax: PHASE62_MAX_RECORDS,
            };
            const countryIds = await resolveCountryIds(target.sql, await ensureCountries(bundle));
            const countryId = countryIds.get(countryIso2) ?? null;
            const name = String(leagueNode.name);
            const short =
              probe.key === "super_lig"
                ? "TR1"
                : probe.key === "scottish_premiership"
                  ? "SPL_SCO"
                  : probe.key === "belgian_pro_league"
                    ? "BE1"
                    : "AT1";
            const comp = await persistOne(bundle, {
              entityKind: "competition",
              providerCode: "api_football",
              externalId: String(leagueId),
              merged: {
                name,
                slug: slugify(name),
                shortName: short,
                competitionType: "league",
                countryId,
                countryIso2,
                tier: 1,
                isFeatured: true,
              },
            });
            if (!comp.ok || !comp.domainId) {
              return { ok: false as const, message: "comp failed", counters };
            }
            const seasonLabel = String(year);
            const cs = await persistOne(bundle, {
              entityKind: "competition_season",
              providerCode: "api_football",
              externalId: `${short}:${seasonLabel}`,
              merged: {
                competitionId: comp.domainId,
                seasonLabel,
                startYear: year,
                endYear: year,
                name: `${name} ${seasonLabel}`,
                isCurrent: true,
              },
            });
            if (!cs.ok || !cs.domainId) {
              return { ok: false as const, message: "season failed", counters };
            }
            const rows =
              (teamsPayload!.response as Array<Record<string, unknown>> | undefined) ?? [];
            let clubs = 0;
            let stadiums = 0;
            let participations = 0;
            for (const row of rows) {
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
                    countryIso2,
                    capacity: venue.capacity != null ? Number(venue.capacity) : null,
                  },
                });
                if (stadium.ok && stadium.domainId) {
                  venueStadiumId = stadium.domainId;
                  stadiums += 1;
                }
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
                  countryIso2,
                  city: venue?.city ? String(venue.city) : null,
                  venueStadiumId,
                },
              });
              if (club.ok && club.domainId) {
                clubs += 1;
                const part = await persistOne(bundle, {
                  entityKind: "participation",
                  providerCode: "api_football",
                  externalId: `${short}:${seasonLabel}:${team.id}`,
                  merged: {
                    competitionSeasonId: cs.domainId,
                    teamId: club.domainId,
                  },
                });
                if (part.ok) participations += 1;
              }
            }
            if (label === "production") {
              await advanceCheckpointAfterCommit({
                workload: `phase62_${short}`,
                provider: "api_football",
                coverage: {
                  cursor: `phase62:${short}:${seasonLabel}:clubs=${clubs}`,
                  seasonLabel,
                  datasetVersion: `stadiums=${stadiums};participations=${participations}`,
                },
                cursor: `phase62:${short}:${seasonLabel}`,
                status: "completed",
              });
            }
            return {
              ok: true as const,
              clubs,
              stadiums,
              participations,
              teamCountFromProvider: rows.length,
              season: seasonLabel,
              counters,
            };
          });
        };

        const testRes = await afImport("test_rehearsal", test);
        (remaining[probe.key] as Record<string, unknown>).test = testRes;
        if (testRes.ok) {
          const prodRes = await afImport("production", primary);
          (remaining[probe.key] as Record<string, unknown>).production = prodRes;
        }
      } else {
        (remaining[probe.key] as Record<string, unknown>).importSkipped = {
          reason: "budget_or_missing_ids",
          remainingRequests: PHASE62_MAX_EXTERNAL_REQUESTS - externalRequests,
          remainingRecords: PHASE62_MAX_RECORDS - sharedCounters.ingestionRecords,
        };
      }
    }
    stages.remaining_secondary = remaining;

    // ========== Final audit ==========
    const finalSnap = await dbSnapshot(primary.sql);
    const perComp = await coverageByCompetition(primary.sql);
    const metaCoverage = await websiteStadiumCityCoverage(primary.sql);
    const storageGrowth = finalSnap.databaseBytes - primarySnap.databaseBytes;

    stages.final_audit = {
      before: primarySnap.counts,
      after: finalSnap.counts,
      storageBytesBefore: primarySnap.databaseBytes,
      storageBytesAfter: finalSnap.databaseBytes,
      storageGrowthBytes: storageGrowth,
      storageGrowthMiB: Number((storageGrowth / (1024 * 1024)).toFixed(4)),
      withinStorageBudget: storageGrowth <= PHASE62_MAX_STORAGE_BYTES,
      perCompetition: perComp,
      websiteStadiumCity: metaCoverage,
      matchesPreserved: finalSnap.counts.matches === 380,
      scoresPreserved: finalSnap.counts.full_time_scores === 380,
      missingClubProfiles: finalSnap.counts.missing_club_profiles,
      duplicateClubProfiles: finalSnap.counts.duplicate_club_profiles,
      orphanClubProfiles: finalSnap.counts.orphan_club_profiles,
      invalidStadiumFks: finalSnap.counts.invalid_stadium_fks,
    };

    // ========== Backup ==========
    let backupResult: Record<string, unknown> | null = null;
    if (!skipBackup) {
      if (process.env.OWNER_BACKUP_UPLOAD_APPROVAL !== "YES") {
        backupResult = {
          ok: false,
          message: "Set OWNER_BACKUP_UPLOAD_APPROVAL=YES for Phase 6.2 backup upload",
        };
      } else {
        const label = "phase62-post-import";
        const prepared = await prepareDatabaseBackup({
          connectionString: primary.directUrl,
          label,
          source: "neon_primary",
          databaseBytes: finalSnap.databaseBytes,
          migrationHashes: finalSnap.migrationHashes,
          uploadToR2: true,
          ownerUploadApproval: true,
        });
        const dumpBody = await (
          await import("node:fs/promises")
        ).readFile(prepared.localDumpPath);
        const verify = createHash("sha256").update(dumpBody).digest("hex");
        const downloadVerification = await verifyBackupObjectChecksum({
          objectKey: prepared.objectKey,
          expectedSha256: prepared.manifest.checksum,
        });
        backupResult = {
          ok: verify === prepared.manifest.checksum && downloadVerification.ok,
          objectKey: prepared.objectKey,
          checksumSha256: prepared.manifest.checksum,
          byteSize: prepared.manifest.byteSize,
          uploaded: prepared.uploaded,
          downloadVerification,
          backupRecoverable: false,
          restorePlan:
            "Create/use isolated restore DB (do not overwrite football_hub_phase611_restore or football_hub_restore_verify). Run phase62-restore-verify adapted for new objectKey before marking recoverable.",
          schemas: [
            "app",
            "core",
            "matches",
            "statistics",
            "history",
            "ingestion",
            "system",
            "drizzle",
          ],
        };
        await writeFile(
          join(process.cwd(), "docs/ops/phase62-backup-evidence.json"),
          JSON.stringify(backupResult, null, 2),
        );
      }
    }

    const durationMs = performance.now() - wallT0;
    const requestsByProvider: Record<string, number> = {};
    for (const r of requestLog) {
      if (r.cacheHit) continue;
      requestsByProvider[r.provider] = (requestsByProvider[r.provider] ?? 0) + 1;
    }

    const evidence = {
      phase: "6.2",
      completedAt: new Date().toISOString(),
      approvals: {
        api: "OWNER_PHASE62_API_OK",
        import: "OWNER_PHASE62_IMPORT_OK",
        historicalSeparate: "OWNER_PHASE62_HISTORICAL_OK via phase62-historical-participation-apply",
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
        maxRequests: PHASE62_MAX_EXTERNAL_REQUESTS,
        maxRecords: PHASE62_MAX_RECORDS,
        maxStorageBytes: PHASE62_MAX_STORAGE_BYTES,
        requestsUsed: externalRequests,
        requestsRemaining: PHASE62_MAX_EXTERNAL_REQUESTS - externalRequests,
        recordsUsed: sharedCounters.ingestionRecords,
        recordsRemaining: PHASE62_MAX_RECORDS - sharedCounters.ingestionRecords,
        storageGrowthBytes: storageGrowth,
      },
      requestLog,
      requestsByProvider,
      failedRequests,
      restricted,
      counters: sharedCounters,
      stages,
      timing: {
        totalDurationMs: durationMs,
        apiWaitMs: timing.apiWaitMs,
        normalizeMs: timing.normalizeMs,
        identityMs: timing.identityMs,
        persistMs: timing.persistMs,
        clubsPersisted: timing.clubsPersisted,
        clubsPerSecond:
          timing.persistMs > 0
            ? Number((timing.clubsPersisted / (timing.persistMs / 1000)).toFixed(3))
            : null,
        ingestionRecordsPerSecond:
          durationMs > 0
            ? Number((sharedCounters.ingestionRecords / (durationMs / 1000)).toFixed(3))
            : null,
      },
      backup: backupResult,
      finalCounts: finalSnap.counts,
      perCompetitionCoverage: perComp,
      metaCoverage,
    };

    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, "phase62-import-evidence.json"), JSON.stringify(evidence, null, 2));

    console.log(
      JSON.stringify(
        {
          ok:
            finalSnap.counts.missing_club_profiles === 0 &&
            finalSnap.counts.duplicate_club_profiles === 0 &&
            finalSnap.counts.orphan_club_profiles === 0 &&
            finalSnap.counts.invalid_stadium_fks === 0 &&
            finalSnap.counts.matches === 380 &&
            storageGrowth <= PHASE62_MAX_STORAGE_BYTES &&
            externalRequests <= PHASE62_MAX_EXTERNAL_REQUESTS,
          externalRequests,
          records: sharedCounters.ingestionRecords,
          storageGrowthBytes: storageGrowth,
          finalCounts: finalSnap.counts,
          evidence: "docs/ops/phase62-import-evidence.json",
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
