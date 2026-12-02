/**
 * Phase 6.2 — import free-plan 2024 rosters for SCO/BE/AT when current seasons are restricted.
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
import {
  createProductionPersistCanonical,
  slugify,
} from "../src/lib/ingestion/persistence/production-writers";
import { deterministicHash } from "../src/lib/ingestion/content-hash";
import { upsertExternalEntityId } from "../src/lib/db/repositories/external-ids";
import { writeSourceProvenance } from "../src/lib/db/repositories/ingestion-ops";
import { advanceCheckpointAfterCommit } from "../src/lib/ingestion/checkpoints";
import { prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";
import { createHash } from "node:crypto";
import { assertPhase62Approval } from "./phase62/approvals";
import { PHASE62_MAX_EXTERNAL_REQUESTS, PHASE62_MAX_RECORDS } from "./phase62/scope";
import {
  addAction,
  coverageByCompetition,
  createPayloadCache,
  dbSnapshot,
  emptyCounters,
  websiteStadiumCityCoverage,
  type Counters,
} from "./phase62/import-helpers";

const LEAGUES = [
  { key: "scottish_premiership", leagueId: 179, name: "Premiership", shortName: "SPL_SCO", countryIso2: "GB" },
  { key: "belgian_pro_league", leagueId: 144, name: "Jupiler Pro League", shortName: "BE1", countryIso2: "BE" },
  { key: "austrian_bundesliga", leagueId: 218, name: "Bundesliga", shortName: "AT1", countryIso2: "AT" },
] as const;

async function main() {
  assertPhase62Approval("api");
  assertPhase62Approval("import");
  if (!process.argv.includes("--execute")) {
    console.log(JSON.stringify({ ok: false, message: "Pass --execute" }));
    process.exit(2);
  }

  const evidencePath = join(process.cwd(), "docs/ops/phase62-import-evidence.json");
  const evidence = JSON.parse(await readFile(evidencePath, "utf8")) as Record<string, unknown>;
  const budgets = evidence.budgets as { requestsUsed: number; recordsUsed: number };
  let externalRequests = budgets.requestsUsed ?? 0;
  const priorRecords = budgets.recordsUsed ?? 0;
  const shared = emptyCounters();
  shared.ingestionRecords = priorRecords;

  const { primary, test } = openPrimaryAndTestTargets();
  const payloadCache = await createPayloadCache("phase62-payloads");
  const requestLog: Array<Record<string, unknown>> = [];
  const failed: Array<Record<string, unknown>> = [];
  const beforeSnap = await dbSnapshot(primary.sql);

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
        const map = await upsertExternalEntityId({
          providerCode: input.providerCode,
          entityKind: input.entityKind,
          externalId: input.externalId,
          canonicalEntityId: result.canonicalId,
        });
        if (map.status === "conflicting_mapping") {
          counters.conflicts += 1;
          shared.conflicts += 1;
        }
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

  async function importLeague(
    label: "test_rehearsal" | "production",
    target: typeof primary,
    league: (typeof LEAGUES)[number],
    seasonYear: number,
    teamsPayload: Record<string, unknown>,
  ) {
    const counters = emptyCounters();
    const countryRows = await target.sql`select id, iso2 from core.countries`;
    const countryIds = new Map(countryRows.map((r) => [String(r.iso2), String(r.id)] as const));
    const countryId = countryIds.get(league.countryIso2) ?? null;
    const tag = label === "test_rehearsal" ? "p62t" : "p62f2";
    const comp = await persistOne(target, counters, tag, {
      entityKind: "competition",
      providerCode: "api_football",
      externalId: String(league.leagueId),
      merged: {
        name: league.name,
        slug: slugify(league.name),
        shortName: league.shortName,
        competitionType: "league",
        countryId,
        countryIso2: league.countryIso2,
        tier: 1,
        isFeatured: true,
      },
    });
    if (!comp.ok || !("domainId" in comp) || !comp.domainId) {
      return { ok: false as const, message: "comp failed", counters };
    }
    const seasonLabel = String(seasonYear);
    const cs = await persistOne(target, counters, tag, {
      entityKind: "competition_season",
      providerCode: "api_football",
      externalId: `${league.shortName}:${seasonLabel}`,
      merged: {
        competitionId: comp.domainId,
        seasonLabel,
        startYear: seasonYear,
        endYear: seasonYear,
        name: `${league.name} ${seasonLabel}`,
        isCurrent: false,
      },
    });
    if (!cs.ok || !("domainId" in cs) || !cs.domainId) {
      return { ok: false as const, message: "season failed", counters };
    }
    const rows = (teamsPayload.response as Array<Record<string, unknown>> | undefined) ?? [];
    let clubs = 0;
    let stadiums = 0;
    let participations = 0;
    for (const row of rows) {
      const team = row.team as Record<string, unknown> | undefined;
      const venue = row.venue as Record<string, unknown> | undefined;
      if (!team?.name) continue;
      let venueStadiumId: string | null = null;
      if (venue?.name) {
        const stadium = await persistOne(target, counters, tag, {
          entityKind: "stadium",
          providerCode: "api_football",
          externalId: String(venue.id ?? `${team.id}-venue`),
          merged: {
            name: String(venue.name),
            slug: slugify(String(venue.name)),
            city: venue.city ? String(venue.city) : null,
            countryIso2: league.countryIso2,
            capacity: venue.capacity != null ? Number(venue.capacity) : null,
          },
        });
        if (stadium.ok && "domainId" in stadium && stadium.domainId) {
          venueStadiumId = stadium.domainId;
          stadiums += 1;
        }
      }
      const club = await persistOne(target, counters, tag, {
        entityKind: "club",
        providerCode: "api_football",
        externalId: String(team.id),
        merged: {
          name: String(team.name),
          slug: slugify(String(team.name)),
          shortName: team.code ? String(team.code) : null,
          teamKind: "club",
          countryId,
          countryIso2: league.countryIso2,
          city: venue?.city ? String(venue.city) : null,
          venueStadiumId,
        },
      });
      if (club.ok && "domainId" in club && club.domainId) {
        clubs += 1;
        const part = await persistOne(target, counters, tag, {
          entityKind: "participation",
          providerCode: "api_football",
          externalId: `${league.shortName}:${seasonLabel}:${team.id}`,
          merged: { competitionSeasonId: cs.domainId, teamId: club.domainId },
        });
        if (part.ok) participations += 1;
      }
    }
    if (label === "production") {
      await withExplicitDb(target.db, async () => {
        await advanceCheckpointAfterCommit({
          workload: `phase62_${league.shortName}_${seasonLabel}`,
          provider: "api_football",
          coverage: {
            cursor: `phase62:${league.shortName}:${seasonLabel}:clubs=${clubs}`,
            seasonLabel,
          },
          cursor: `phase62:${league.shortName}:${seasonLabel}`,
          status: "completed",
        });
      });
    }
    return {
      ok: true as const,
      seasonYear,
      teamCountFromProvider: rows.length,
      clubs,
      stadiums,
      participations,
      counters,
    };
  }

  const stages: Record<string, unknown> = {};
  for (const league of LEAGUES) {
    const year = 2024;
    const key = `af_teams_${league.key}_${year}`;
    let payload = payloadCache.get(key) as Record<string, unknown> | undefined;
    if (!payload) {
      const res = await af.teams({ league: league.leagueId, season: year });
      if (!res.ok) {
        failed.push({
          provider: "api_football",
          path: `/teams?league=${league.leagueId}&season=${year}`,
          message: res.message,
        });
        stages[league.key] = { ok: false, message: res.message, requestedSeason: year };
        continue;
      }
      payload = res.data as Record<string, unknown>;
      const rows = (payload.response as unknown[]) ?? [];
      if (!rows.length) {
        stages[league.key] = { ok: false, message: "empty", requestedSeason: year };
        continue;
      }
      await payloadCache.remember(key, payload);
    }
    const testRes = await importLeague("test_rehearsal", test, league, year, payload);
    stages[`${league.key}_test`] = testRes;
    if (testRes.ok) {
      stages[`${league.key}_production`] = await importLeague(
        "production",
        primary,
        league,
        year,
        payload,
      );
    }
  }

  const finalSnap = await dbSnapshot(primary.sql);
  const perComp = await coverageByCompetition(primary.sql);
  const meta = await websiteStadiumCityCoverage(primary.sql);

  let backup: Record<string, unknown> | null = null;
  if (process.env.OWNER_BACKUP_UPLOAD_APPROVAL === "YES") {
    const prepared = await prepareDatabaseBackup({
      connectionString: primary.directUrl,
      label: "phase62-post-import-final",
      source: "neon_primary",
      databaseBytes: finalSnap.databaseBytes,
      migrationHashes: finalSnap.migrationHashes,
      uploadToR2: true,
      ownerUploadApproval: true,
    });
    const dumpBody = await (await import("node:fs/promises")).readFile(prepared.localDumpPath);
    const verify = createHash("sha256").update(dumpBody).digest("hex");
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
        "Isolated restore on a new DB name (do not overwrite prior restore DBs). Mark recoverable only after restore succeeds.",
    };
    await writeFile(
      join(process.cwd(), "docs/ops/phase62-backup-evidence.json"),
      JSON.stringify(backup, null, 2),
    );
  }

  evidence.followupRemaining = {
    completedAt: new Date().toISOString(),
    requestsUsedTotal: externalRequests,
    recordsUsedTotal: shared.ingestionRecords,
    recordsAdded: shared.ingestionRecords - priorRecords,
    requestLog,
    failedRequests: failed,
    stages,
    storageBytesBefore: beforeSnap.databaseBytes,
    storageBytesAfter: finalSnap.databaseBytes,
    storageGrowthBytes: finalSnap.databaseBytes - beforeSnap.databaseBytes,
  };
  (evidence.budgets as Record<string, unknown>).requestsUsed = externalRequests;
  (evidence.budgets as Record<string, unknown>).requestsRemaining =
    PHASE62_MAX_EXTERNAL_REQUESTS - externalRequests;
  (evidence.budgets as Record<string, unknown>).recordsUsed = shared.ingestionRecords;
  (evidence.budgets as Record<string, unknown>).recordsRemaining =
    PHASE62_MAX_RECORDS - shared.ingestionRecords;
  evidence.finalCounts = finalSnap.counts;
  evidence.perCompetitionCoverage = perComp;
  evidence.metaCoverage = meta;
  evidence.backup = backup;
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2));

  console.log(
    JSON.stringify(
      {
        ok: true,
        externalRequests,
        recordsAdded: shared.ingestionRecords - priorRecords,
        finalCounts: finalSnap.counts,
        backup,
        stages,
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
