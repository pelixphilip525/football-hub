import type postgres from "postgres";
import {
  createApiEngine,
  resolveSecretFromEnv,
  type ApiManagementStore,
  type CredentialEnvMap,
  type HttpTransport,
} from "@/lib/api-management";
import { persistResolvedFixture } from "@/lib/ingestion/persistence/resolved-fixture";
import { createApiFootballClient } from "@/lib/providers/api-football/operations";

import { ACTIVE_MATCH_DETAIL_CAP, dailyAttemptCount } from "@/lib/workers/collection-policy";

const JOB_KEY = "events_lineups_statistics:cloud";
const REMAINING_BUDGET = ACTIVE_MATCH_DETAIL_CAP;
const EVENTS_PATH = "/fixtures/events";
const NO_RETRY = { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 };

/** Observed API-Football free-plan window for fixture payloads. */
export const FREE_PLAN_EVENTS_FROM = "2022-01-01";
export const FREE_PLAN_EVENTS_UNTIL = "2025-01-01";

export function normalizeFixtureId(externalId: string) {
  const digits = externalId.startsWith("af:") ? externalId.slice(3) : externalId;
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

export function isFreePlanEventsKickoff(kickoff: string | null) {
  if (!kickoff || kickoff.length < 10) return false;
  return kickoff >= FREE_PLAN_EVENTS_FROM && kickoff < FREE_PLAN_EVENTS_UNTIL;
}

export type CollectionDiagnostic = {
  provider: "api_football";
  endpoint: typeof EVENTS_PATH;
  fixtureId: number | null;
  httpStatus: number | null;
  errorCategory: string | null;
  credentialAvailable: boolean;
  credentialEnvVar: string | null;
  quotaReserved: boolean;
  retryEligible: boolean;
};

type DetailName = "lineups" | "statistics" | "players";
type Checkpoint = {
  collectedIds?: string[];
  chargedIds?: string[];
  httpCount?: number;
  usageDate?: string;
  at?: string;
  detailPending?: Array<{ externalId: string; endpoints: DetailName[] }>;
};

export function isTransientProviderFailure(errorClass: string, httpStatus: number | null) {
  if (errorClass === "rate_limited" || errorClass === "unavailable" || errorClass === "timeout" || errorClass === "network") return true;
  return errorClass === "provider_error" && httpStatus != null && httpStatus >= 500;
}

function diagnostic(input: Omit<CollectionDiagnostic, "provider" | "endpoint">): CollectionDiagnostic {
  return { provider: "api_football", endpoint: EVENTS_PATH, ...input };
}

export async function collectOneMappedFixtureEvents(
  sql: postgres.Sql,
  store: ApiManagementStore,
  options: { env?: CredentialEnvMap; transport?: HttpTransport; details?: boolean; budget?: number; runCap?: number } = {},
) {
  const env = options.env ?? process.env;
  const groups = await store.listQuotaGroups("api_football");
  const credentials = await store.listCredentials("api_football");
  const group = groups.find((item) => item.sharedAllowance);
  const enabled = credentials.filter((item) => item.isEnabled && item.quotaGroupId === group?.id);
  const credentialEnvVar = enabled.find((item) => resolveSecretFromEnv(item.secretEnvVar, env))?.secretEnvVar
    ?? enabled[0]?.secretEnvVar
    ?? null;
  const credentialAvailable = enabled.some((item) => resolveSecretFromEnv(item.secretEnvVar, env) != null);
  if (!group || enabled.length === 0) {
    return {
      providerRequests: 0,
      imported: false as const,
      reason: "api_football_quota_unavailable" as const,
      diagnostic: diagnostic({
        fixtureId: null,
        httpStatus: null,
        errorCategory: "quota_unavailable",
        credentialAvailable,
        credentialEnvVar,
        quotaReserved: false,
        retryEligible: false,
      }),
    };
  }
  if (!credentialAvailable) {
    return {
      providerRequests: 0,
      imported: false as const,
      reason: "api_football_secret_unavailable" as const,
      diagnostic: diagnostic({
        fixtureId: null,
        httpStatus: null,
        errorCategory: "missing_credential",
        credentialAvailable: false,
        credentialEnvVar,
        quotaReserved: false,
        retryEligible: false,
      }),
    };
  }
  const prior = await sql<{ checkpoint_json: Checkpoint | null }[]>`
    select checkpoint_json from system.sync_jobs where job_key = ${JOB_KEY} limit 1`;
  const checkpoint = prior[0]?.checkpoint_json ?? {};
  const collectedIds = checkpoint.collectedIds ?? [];
  const chargedIds = checkpoint.chargedIds ?? [];
  const httpCount = dailyAttemptCount(checkpoint);
  const usageDate = new Date().toISOString().slice(0, 10);
  const spent = new Set([...collectedIds, ...chargedIds]);
  const dailyCap = options.budget ?? REMAINING_BUDGET;
  const runCap = options.runCap ?? 4;
  if (runCap <= 0 || httpCount >= dailyCap) {
    return { providerRequests: 0, imported: false as const, reason: "budget_complete" as const, collected: collectedIds.length };
  }
  const pending = checkpoint.detailPending?.[0];
  const pendingFixture = pending ? normalizeFixtureId(pending.externalId) : null;
  if (options.details && pending && pendingFixture != null && pending.endpoints.length > 0) {
    const engine = createApiEngine({ store, env, transport: options.transport, retryPolicy: NO_RETRY });
    const client = createApiFootballClient(engine);
    const room = Math.min(4, dailyCap - httpCount, runCap);
    let detailRequests = 0;
    const still: DetailName[] = [];
    const payloads: Record<DetailName, unknown> = { lineups: { response: [] }, statistics: { response: [] }, players: { response: [] } };
    for (const name of pending.endpoints) {
      if (detailRequests >= room) {
        still.push(name);
        continue;
      }
      const detail = name === "lineups" ? await client.fixtureLineups(pendingFixture) : name === "statistics" ? await client.fixtureStatistics(pendingFixture) : await client.fixturePlayers(pendingFixture);
      detailRequests += 1;
      if (!detail.ok) {
        const status = "statusCode" in detail ? detail.statusCode ?? null : null;
        if (isTransientProviderFailure(detail.errorClass, status)) still.push(name);
        continue;
      }
      payloads[name] = detail.data;
    }
    if (detailRequests > 0) {
      await persistResolvedFixture(sql, {
        fixtureExternalId: pending.externalId,
        eventsPayload: { response: [] },
        lineupsPayload: payloads.lineups,
        statisticsPayload: payloads.statistics,
        playersPayload: payloads.players,
      });
    }
    await store.upsertJob({
      jobKey: JOB_KEY,
      workload: "events_lineups_statistics",
      status: "completed",
      checkpointJson: {
        collectedIds,
        chargedIds,
        usageDate,
        httpCount: httpCount + detailRequests,
        detailPending: still.length > 0 ? [{ externalId: pending.externalId, endpoints: still }] : [],
        lastExternalId: pending.externalId,
        providerRequests: detailRequests,
        at: new Date().toISOString(),
      },
    });
    return {
      providerRequests: detailRequests,
      imported: true as const,
      reason: still.length > 0 ? "detail_retry_pending" as const : "persisted" as const,
      externalId: pending.externalId,
      retryEligible: still.length > 0,
      collected: collectedIds.length,
    };
  }
  const rows = await sql<{ external_id: string; kickoff_at: string | null }[]>`
    select e.external_id, m.kickoff_at::text as kickoff_at
    from ingestion.external_entity_ids e
    join core.entity_registry er on er.id = e.canonical_entity_id
    join matches.matches m on m.id::text = er.metadata->>'matchId'
    where e.provider_code = 'api_football' and e.entity_kind = 'match'
      and m.kickoff_at >= ${FREE_PLAN_EVENTS_FROM}::timestamptz
      and m.kickoff_at < ${FREE_PLAN_EVENTS_UNTIL}::timestamptz
      and not exists (select 1 from matches.match_events ev where ev.match_id = m.id)
    order by m.kickoff_at asc
    limit 40`;
  const eligible = rows.filter((row) => isFreePlanEventsKickoff(row.kickoff_at) && !spent.has(row.external_id));
  const chosen = eligible.find((row) => normalizeFixtureId(row.external_id) != null);
  const externalId = chosen?.external_id;
  const fixtureId = externalId ? normalizeFixtureId(externalId) : null;
  if (!externalId || fixtureId == null) {
    const restricted = rows.some((row) => row.kickoff_at != null && !isFreePlanEventsKickoff(row.kickoff_at));
    return {
      providerRequests: 0,
      imported: false as const,
      reason: restricted ? "restricted_season" as const : "no_mapped_fixture_without_events" as const,
      diagnostic: diagnostic({
        fixtureId: null,
        httpStatus: null,
        errorCategory: restricted ? "restricted_season" : "no_fixture",
        credentialAvailable: true,
        credentialEnvVar,
        quotaReserved: false,
        retryEligible: false,
      }),
    };
  }
  const engine = createApiEngine({
    store,
    env,
    transport: options.transport,
    retryPolicy: NO_RETRY,
  });
  const client = createApiFootballClient(engine);
  const result = await client.fixtureEvents(fixtureId);
  if (!result.ok) {
    const errorCategory = result.errorClass;
    const httpStatus = "statusCode" in result ? result.statusCode ?? null : null;
    const quotaReserved = httpStatus != null || errorCategory === "provider_error";
    const retryEligible = isTransientProviderFailure(errorCategory, httpStatus);
    if (quotaReserved) {
      await store.upsertJob({
        jobKey: JOB_KEY,
        workload: "events_lineups_statistics",
        status: "failed",
        checkpointJson: {
          collectedIds,
          chargedIds: retryEligible ? chargedIds : [...chargedIds, externalId],
          usageDate,
          httpCount: httpCount + 1,
          lastExternalId: externalId,
          providerRequests: 1,
          at: new Date().toISOString(),
        },
      });
    }
    return {
      providerRequests: quotaReserved ? 1 : 0,
      imported: false as const,
      reason: errorCategory === "quota_exhausted"
        ? "provider_quota_exhausted" as const
        : errorCategory === "auth"
          ? "invalid_credentials" as const
          : errorCategory === "provider_error"
            ? "provider_response_error" as const
            : "provider_request_failed" as const,
      externalId,
      diagnostic: diagnostic({
        fixtureId,
        httpStatus,
        errorCategory,
        credentialAvailable: true,
        credentialEnvVar,
        quotaReserved,
        retryEligible,
      }),
    };
  }
  const written = await persistResolvedFixture(sql, {
    fixtureExternalId: externalId,
    eventsPayload: result.data,
    statisticsPayload: { response: [] },
    lineupsPayload: { response: [] },
    playersPayload: { response: [] },
  });
  const nextIds = written.imported ? [...collectedIds, externalId] : collectedIds;
  let detailRequests = 0;
  const detailPending: DetailName[] = [];
  if (options.details && written.imported) {
    const room = Math.min(3, dailyCap - httpCount - 1, runCap - 1);
    const payloads: Record<DetailName, unknown> = {
      lineups: { response: [] },
      statistics: { response: [] },
      players: { response: [] },
    };
    for (const name of ["lineups", "statistics", "players"] as const) {
      if (detailRequests >= room) break;
      const detail = name === "lineups"
        ? await client.fixtureLineups(fixtureId)
        : name === "statistics"
          ? await client.fixtureStatistics(fixtureId)
          : await client.fixturePlayers(fixtureId);
      detailRequests += 1;
      if (!detail.ok) {
        const status = "statusCode" in detail ? detail.statusCode ?? null : null;
        if (isTransientProviderFailure(detail.errorClass, status)) detailPending.push(name);
        continue;
      }
      payloads[name] = detail.data;
    }
    if (detailRequests > 0) {
      await persistResolvedFixture(sql, {
        fixtureExternalId: externalId,
        eventsPayload: { response: [] },
        lineupsPayload: payloads.lineups,
        statisticsPayload: payloads.statistics,
        playersPayload: payloads.players,
      });
    }
  }
  const retryEligible = detailPending.length > 0;
  await store.upsertJob({
    jobKey: JOB_KEY,
    workload: "events_lineups_statistics",
    status: written.imported ? "completed" : "failed",
    checkpointJson: {
      collectedIds: nextIds,
      chargedIds: written.imported ? chargedIds : [...chargedIds, externalId],
      usageDate,
      httpCount: httpCount + 1 + detailRequests,
      detailPending: detailPending.length > 0 ? [{ externalId, endpoints: detailPending }] : [],
      lastExternalId: externalId,
      providerRequests: 1 + detailRequests,
      at: new Date().toISOString(),
    },
  });
  return {
    providerRequests: 1 + detailRequests,
    externalId,
    collected: nextIds.length,
    retryEligible,
    diagnostic: diagnostic({
      fixtureId,
      httpStatus: 200,
      errorCategory: null,
      credentialAvailable: true,
      credentialEnvVar,
      quotaReserved: true,
      retryEligible,
    }),
    ...written,
  };
}
