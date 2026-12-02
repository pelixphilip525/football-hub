/**
 * Phase 6.2 bounded follow-up within remaining budget:
 * - Saudi teams season 2026 (authorized after 2025 restriction)
 * - If restricted, season 2024 (free-plan window) labeled as 2024 only
 * - Süper Lig (unicode name) discovery + teams for permitted season
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createApiEngine,
  syncCredentialsFromEnv,
  createSqlStore,
} from "../src/lib/api-management";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";
import { withExplicitDb } from "../src/lib/db/client";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { createProductionPersistCanonical, slugify } from "../src/lib/ingestion/persistence/production-writers";
import { deterministicHash } from "../src/lib/ingestion/content-hash";
import { upsertExternalEntityId } from "../src/lib/db/repositories/external-ids";
import { writeSourceProvenance } from "../src/lib/db/repositories/ingestion-ops";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { assertPhase62Approval } from "./phase62/approvals";
import {
  AF_SAUDI,
  PHASE62_MAX_EXTERNAL_REQUESTS,
  PHASE62_MAX_RECORDS,
} from "./phase62/scope";
import {
  addAction,
  createPayloadCache,
  dbSnapshot,
  emptyCounters,
  nameMatchesHint,
  type Counters,
} from "./phase62/import-helpers";

async function main() {
  assertPhase62Approval("api");
  assertPhase62Approval("import");
  if (!process.argv.includes("--execute")) {
    console.log(JSON.stringify({ ok: false, message: "Pass --execute" }));
    process.exit(2);
  }

  const evidencePath = join(process.cwd(), "docs/ops/phase62-import-evidence.json");
  const evidence = JSON.parse(await readFile(evidencePath, "utf8")) as Record<string, unknown>;
  const budgets = evidence.budgets as {
    requestsUsed: number;
    recordsUsed: number;
  };
  let externalRequests = budgets.requestsUsed ?? 0;
  const priorRecords = budgets.recordsUsed ?? 0;

  const { primary, test } = openPrimaryAndTestTargets();
  const payloadCache = await createPayloadCache("phase62-payloads");
  const requestLog: Array<Record<string, unknown>> = [];
  const failed: Array<Record<string, unknown>> = [];
  const shared = emptyCounters();
  // Count prior usage against shared max by seeding ingestionRecords
  shared.ingestionRecords = priorRecords;

  function budgetTransport(provider: string): typeof fetch {
    return async (input, init) => {
      if (externalRequests >= PHASE62_MAX_EXTERNAL_REQUESTS) {
        throw new Error("request budget exhausted");
      }
      externalRequests += 1;
      const url = typeof input === "string" ? input : input.toString();
      requestLog.push({ provider, path: url.replace(/https?:\/\/[^/]+/, ""), cacheHit: false });
      return fetch(input, init);
    };
  }

  const store = createSqlStore(primary.sql);
  await syncCredentialsFromEnv(store, process.env);
  const af = createApiFootballClient(
    createApiEngine({
      store,
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
      transport: budgetTransport("api_football"),
    }),
  );

  async function persistOne(
    target: typeof primary,
    counters: Counters,
    tag: string,
    input: {
      entityKind: string;
      merged: Record<string, unknown>;
      providerCode: string;
      externalId: string;
    },
  ) {
    if (shared.ingestionRecords >= PHASE62_MAX_RECORDS) {
      addAction(counters, "reject");
      addAction(shared, "reject");
      return { ok: false as const, message: "record budget" };
    }
    return withExplicitDb(target.db, async () => {
      const { persistCanonical } = createProductionPersistCanonical({ sql: target.sql });
      const contentHash = deterministicHash(input.merged);
      const result = await persistCanonical({
        entityKind: input.entityKind,
        merged: input.merged,
        contentHash,
        action: "insert",
        providerCode: input.providerCode,
        externalId: input.externalId,
      });
      if (!result.ok) {
        addAction(counters, "reject");
        addAction(shared, "reject");
        return result;
      }
      addAction(counters, result.action);
      addAction(shared, result.action);
      if (result.canonicalId) {
        await upsertExternalEntityId({
          providerCode: input.providerCode,
          entityKind: input.entityKind,
          externalId: input.externalId,
          canonicalEntityId: result.canonicalId,
        });
        await writeSourceProvenance({
          canonicalEntityId: result.canonicalId,
          recordKind: input.entityKind,
          recordId: result.domainId ?? result.canonicalId,
          providerCode: input.providerCode,
          contentHash,
          payload: { externalId: input.externalId, tag },
        });
      }
      return result;
    });
  }

  async function importAfSeason(input: {
    label: "test_rehearsal" | "production";
    target: typeof primary;
    leagueId: number;
    leagueName: string;
    shortName: string;
    countryIso2: string;
    seasonYear: number;
    teamsPayload: Record<string, unknown>;
    isCurrent: boolean;
    priorityHints?: readonly string[];
  }) {
    const counters = emptyCounters();
    const countryRows = await input.target.sql`select id, iso2 from core.countries`;
    const countryIds = new Map(
      countryRows.map((r) => [String(r.iso2), String(r.id)] as const),
    );
    const countryId = countryIds.get(input.countryIso2) ?? null;
    const comp = await persistOne(input.target, counters, input.label === "test_rehearsal" ? "p62t" : "p62f", {
      entityKind: "competition",
      providerCode: "api_football",
      externalId: String(input.leagueId),
      merged: {
        name: input.leagueName,
        slug: slugify(input.leagueName),
        shortName: input.shortName,
        competitionType: "league",
        countryId,
        countryIso2: input.countryIso2,
        tier: 1,
        isFeatured: true,
      },
    });
    if (!comp.ok || !("domainId" in comp) || !comp.domainId) {
      return { ok: false as const, message: "comp failed", counters };
    }
    const label = String(input.seasonYear);
    const cs = await persistOne(input.target, counters, input.label === "test_rehearsal" ? "p62t" : "p62f", {
      entityKind: "competition_season",
      providerCode: "api_football",
      externalId: `${input.shortName}:${label}`,
      merged: {
        competitionId: comp.domainId,
        seasonLabel: label,
        startYear: input.seasonYear,
        endYear: input.seasonYear,
        name: `${input.leagueName} ${label}`,
        isCurrent: input.isCurrent,
      },
    });
    if (!cs.ok || !("domainId" in cs) || !cs.domainId) {
      return { ok: false as const, message: "season failed", counters };
    }
    const rows = (input.teamsPayload.response as Array<Record<string, unknown>> | undefined) ?? [];
    let clubs = 0;
    let stadiums = 0;
    let participations = 0;
    const priorityHits: string[] = [];
    for (const row of rows) {
      const team = row.team as Record<string, unknown> | undefined;
      const venue = row.venue as Record<string, unknown> | undefined;
      if (!team?.name) continue;
      const name = String(team.name);
      for (const hint of input.priorityHints ?? []) {
        if (nameMatchesHint(name, hint) && !priorityHits.includes(hint)) priorityHits.push(hint);
      }
      let venueStadiumId: string | null = null;
      if (venue?.name) {
        const stadium = await persistOne(input.target, counters, input.label === "test_rehearsal" ? "p62t" : "p62f", {
          entityKind: "stadium",
          providerCode: "api_football",
          externalId: String(venue.id ?? `${team.id}-venue`),
          merged: {
            name: String(venue.name),
            slug: slugify(String(venue.name)),
            city: venue.city ? String(venue.city) : null,
            countryIso2: input.countryIso2,
            capacity: venue.capacity != null ? Number(venue.capacity) : null,
          },
        });
        if (stadium.ok && "domainId" in stadium && stadium.domainId) {
          venueStadiumId = stadium.domainId;
          stadiums += 1;
        }
      }
      const club = await persistOne(input.target, counters, input.label === "test_rehearsal" ? "p62t" : "p62f", {
        entityKind: "club",
        providerCode: "api_football",
        externalId: String(team.id),
        merged: {
          name,
          slug: slugify(name),
          shortName: team.code ? String(team.code) : null,
          teamKind: "club",
          countryId,
          countryIso2: input.countryIso2,
          city: venue?.city ? String(venue.city) : null,
          venueStadiumId,
        },
      });
      if (club.ok && "domainId" in club && club.domainId) {
        clubs += 1;
        const part = await persistOne(input.target, counters, input.label === "test_rehearsal" ? "p62t" : "p62f", {
          entityKind: "participation",
          providerCode: "api_football",
          externalId: `${input.shortName}:${label}:${team.id}`,
          merged: { competitionSeasonId: cs.domainId, teamId: club.domainId },
        });
        if (part.ok) participations += 1;
      }
    }
    if (input.label === "production") {
      await withExplicitDb(input.target.db, async () => {
        await advanceCheckpointAfterCommit({
          workload: `phase62_${input.shortName}_${label}`,
          provider: "api_football",
          coverage: {
            cursor: `phase62:${input.shortName}:${label}:clubs=${clubs}`,
            seasonLabel: label,
          },
          cursor: `phase62:${input.shortName}:${label}`,
          status: "completed",
        });
      });
    }
    return {
      ok: true as const,
      seasonYear: input.seasonYear,
      teamCountFromProvider: rows.length,
      clubs,
      stadiums,
      participations,
      priorityHits,
      counters,
    };
  }

  const followup: Record<string, unknown> = {};

  // --- Saudi 2026 then 2024 ---
  async function fetchSaudi(year: number) {
    const key = `af_saudi_teams_${year}`;
    const cached = payloadCache.get(key) as Record<string, unknown> | undefined;
    if (cached) return { ok: true as const, data: cached, fromCache: true };
    const res = await af.teams({ league: AF_SAUDI.leagueId, season: year });
    if (!res.ok) {
      failed.push({
        provider: "api_football",
        path: `/teams?league=${AF_SAUDI.leagueId}&season=${year}`,
        message: res.message,
      });
      return { ok: false as const, message: res.message };
    }
    const data = res.data as Record<string, unknown>;
    const rows = (data.response as unknown[]) ?? [];
    if (!rows.length) return { ok: false as const, message: "empty" };
    await payloadCache.remember(key, data);
    return { ok: true as const, data, fromCache: false };
  }

  let saudiYear: number | null = null;
  let saudiPayload: Record<string, unknown> | null = null;
  for (const year of [2026, 2024] as const) {
    const res = await fetchSaudi(year);
    followup[`saudi_teams_${year}`] = res.ok
      ? { ok: true, fromCache: "fromCache" in res ? res.fromCache : false, teamCount: ((res.data.response as unknown[]) ?? []).length }
      : { ok: false, message: res.message };
    if (res.ok) {
      saudiYear = year;
      saudiPayload = res.data;
      break;
    }
  }

  if (saudiPayload && saudiYear != null) {
    const testRes = await importAfSeason({
      label: "test_rehearsal",
      target: test,
      leagueId: AF_SAUDI.leagueId,
      leagueName: AF_SAUDI.name,
      shortName: AF_SAUDI.shortName,
      countryIso2: "SA",
      seasonYear: saudiYear,
      teamsPayload: saudiPayload,
      isCurrent: saudiYear === 2026,
      priorityHints: AF_SAUDI.priorityClubNameHints,
    });
    followup.saudi_test = testRes;
    if (testRes.ok) {
      const prodRes = await importAfSeason({
        label: "production",
        target: primary,
        leagueId: AF_SAUDI.leagueId,
        leagueName: AF_SAUDI.name,
        shortName: AF_SAUDI.shortName,
        countryIso2: "SA",
        seasonYear: saudiYear,
        teamsPayload: saudiPayload,
        isCurrent: saudiYear === 2026,
        priorityHints: AF_SAUDI.priorityClubNameHints,
      });
      followup.saudi_production = prodRes;
    }
  } else {
    followup.saudi_import = { skipped: true, coverageIncomplete: true };
  }

  // --- Süper Lig (league 203) ---
  {
    const leagueId = 203;
    const yearCandidates = [2026, 2024] as const;
    let year: number | null = null;
    let teamsPayload: Record<string, unknown> | null = null;
    for (const y of yearCandidates) {
      const key = `af_teams_super_lig_${y}`;
      let payload = payloadCache.get(key) as Record<string, unknown> | undefined;
      if (!payload) {
        const res = await af.teams({ league: leagueId, season: y });
        if (!res.ok) {
          failed.push({
            provider: "api_football",
            path: `/teams?league=${leagueId}&season=${y}`,
            message: res.message,
          });
          followup[`super_lig_teams_${y}`] = { ok: false, message: res.message };
          continue;
        }
        payload = res.data as Record<string, unknown>;
        const rows = (payload.response as unknown[]) ?? [];
        if (!rows.length) {
          followup[`super_lig_teams_${y}`] = { ok: false, message: "empty" };
          continue;
        }
        await payloadCache.remember(key, payload);
      }
      year = y;
      teamsPayload = payload;
      followup[`super_lig_teams_${y}`] = {
        ok: true,
        teamCount: ((payload.response as unknown[]) ?? []).length,
      };
      break;
    }
    if (teamsPayload && year != null) {
      const testRes = await importAfSeason({
        label: "test_rehearsal",
        target: test,
        leagueId,
        leagueName: "Süper Lig",
        shortName: "TR1",
        countryIso2: "TR",
        seasonYear: year,
        teamsPayload,
        isCurrent: year === 2026,
      });
      followup.super_lig_test = testRes;
      if (testRes.ok) {
        const prodRes = await importAfSeason({
          label: "production",
          target: primary,
          leagueId,
          leagueName: "Süper Lig",
          shortName: "TR1",
          countryIso2: "TR",
          seasonYear: year,
          teamsPayload,
          isCurrent: year === 2026,
        });
        followup.super_lig_production = prodRes;
      }
    } else {
      followup.super_lig = {
        competitionId: 203,
        competitionName: "Süper Lig",
        coverageGap: true,
        note: "Unicode name missed in first pass; teams still restricted or empty",
      };
    }
  }

  const finalSnap = await dbSnapshot(primary.sql);
  const deltaRecords = shared.ingestionRecords - priorRecords;
  evidence.followup = {
    completedAt: new Date().toISOString(),
    requestsUsedTotal: externalRequests,
    requestsAdded: externalRequests - (budgets.requestsUsed ?? 0),
    recordsUsedTotal: shared.ingestionRecords,
    recordsAdded: deltaRecords,
    requestLog,
    failedRequests: failed,
    stages: followup,
    finalCounts: finalSnap.counts,
  };
  (evidence.budgets as Record<string, unknown>).requestsUsed = externalRequests;
  (evidence.budgets as Record<string, unknown>).requestsRemaining =
    PHASE62_MAX_EXTERNAL_REQUESTS - externalRequests;
  (evidence.budgets as Record<string, unknown>).recordsUsed = shared.ingestionRecords;
  (evidence.budgets as Record<string, unknown>).recordsRemaining =
    PHASE62_MAX_RECORDS - shared.ingestionRecords;
  evidence.finalCounts = finalSnap.counts;
  (evidence.counters as Counters).inserted =
    ((evidence.counters as Counters).inserted ?? 0) +
    (shared.inserted);
  // Keep raw followup counters separate; don't double-count misleadingly in summary
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2));

  console.log(
    JSON.stringify(
      {
        ok: true,
        externalRequests,
        recordsAdded: deltaRecords,
        finalCounts: finalSnap.counts,
        followup,
      },
      null,
      2,
    ),
  );

  await primary.end();
  await test.end();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
