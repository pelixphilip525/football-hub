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

const JOB_KEY = "events_lineups_statistics:cloud";
const REMAINING_BUDGET = 8;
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

type Checkpoint = { collectedIds?: string[]; chargedIds?: string[]; httpCount?: number };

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
  options: { env?: CredentialEnvMap; transport?: HttpTransport } = {},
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
  const httpCount = checkpoint.httpCount ?? 0;
  const spent = new Set([...collectedIds, ...chargedIds]);
  if (spent.size >= REMAINING_BUDGET || httpCount >= REMAINING_BUDGET) {
    return { providerRequests: 0, imported: false as const, reason: "budget_complete" as const, collected: collectedIds.length };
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
  const nextIds = [...collectedIds, externalId];
  await store.upsertJob({
    jobKey: JOB_KEY,
    workload: "events_lineups_statistics",
    status: written.imported ? "completed" : "failed",
    checkpointJson: {
      collectedIds: written.imported ? nextIds : collectedIds,
      chargedIds: written.imported ? chargedIds : [...chargedIds, externalId],
      lastExternalId: externalId,
      providerRequests: 1,
      at: new Date().toISOString(),
    },
  });
  return {
    providerRequests: 1,
    externalId,
    collected: written.imported ? nextIds.length : collectedIds.length,
    diagnostic: diagnostic({
      fixtureId,
      httpStatus: 200,
      errorCategory: null,
      credentialAvailable: true,
      credentialEnvVar,
      quotaReserved: true,
      retryEligible: false,
    }),
    ...written,
  };
}
