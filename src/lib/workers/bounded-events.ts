import type postgres from "postgres";
import { createApiEngine, type ApiManagementStore } from "@/lib/api-management";
import { persistResolvedFixture } from "@/lib/ingestion/persistence/resolved-fixture";
import { createApiFootballClient } from "@/lib/providers/api-football/operations";

const JOB_KEY = "events_lineups_statistics:cloud";
const REMAINING_BUDGET = 8;

function fixtureNumber(externalId: string) {
  const digits = externalId.startsWith("af:") ? externalId.slice(3) : externalId;
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

export async function collectOneMappedFixtureEvents(sql: postgres.Sql, store: ApiManagementStore) {
  const groups = await store.listQuotaGroups("api_football");
  const credentials = await store.listCredentials("api_football");
  const group = groups.find((item) => item.sharedAllowance);
  if (!group || !credentials.some((item) => item.isEnabled && item.quotaGroupId === group.id)) {
    return { providerRequests: 0, imported: false, reason: "api_football_quota_unavailable" as const };
  }
  const prior = await sql<{ checkpoint_json: { collectedIds?: string[] } | null }[]>`
    select checkpoint_json from system.sync_jobs where job_key = ${JOB_KEY} limit 1`;
  const collectedIds = prior[0]?.checkpoint_json?.collectedIds ?? [];
  if (collectedIds.length >= REMAINING_BUDGET) {
    return { providerRequests: 0, imported: false, reason: "budget_complete" as const, collected: collectedIds.length };
  }
  const seen = new Set(collectedIds);
  const rows = await sql<{ external_id: string }[]>`
    select e.external_id
    from ingestion.external_entity_ids e
    join core.entity_registry er on er.id = e.canonical_entity_id
    join matches.matches m on m.id::text = er.metadata->>'matchId'
    where e.provider_code = 'api_football' and e.entity_kind = 'match'
      and not exists (select 1 from matches.match_events ev where ev.match_id = m.id)
    limit 40`;
  const externalId = rows.map((row) => row.external_id).find((id) => fixtureNumber(id) != null && !seen.has(id));
  const fixtureId = externalId ? fixtureNumber(externalId) : null;
  if (!externalId || fixtureId == null) return { providerRequests: 0, imported: false, reason: "no_mapped_fixture_without_events" as const };
  const engine = createApiEngine({ store, retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } });
  const client = createApiFootballClient(engine);
  const result = await client.fixtureEvents(fixtureId);
  if (!result.ok) return { providerRequests: 1, imported: false, reason: "provider_request_failed" as const, externalId };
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
    status: "completed",
    checkpointJson: { collectedIds: nextIds, lastExternalId: externalId, providerRequests: 1, at: new Date().toISOString() },
  });
  return { providerRequests: 1, externalId, collected: nextIds.length, ...written };
}
