import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import type postgres from "postgres";
import { createApiEngine, type ApiManagementStore } from "@/lib/api-management";
import { persistResolvedFixture } from "@/lib/ingestion/persistence/resolved-fixture";
import { createApiFootballClient } from "@/lib/providers/api-football/operations";

const EVIDENCE = path.join("docs", "ops", "phase16b-cloud-once.json");
const SKIPPED = new Set(["1035037", "1208021"]);

export async function collectOneMappedFixtureEvents(sql: postgres.Sql, store: ApiManagementStore) {
  if (existsSync(EVIDENCE)) {
    const prior = JSON.parse(readFileSync(EVIDENCE, "utf8")) as { finished?: boolean };
    if (prior.finished === true) return { providerRequests: 0, imported: false, reason: "cloud_job_already_finished" as const };
  }
  const groups = await store.listQuotaGroups("api_football");
  const credentials = await store.listCredentials("api_football");
  const group = groups.find((item) => item.sharedAllowance);
  if (!group || !credentials.some((item) => item.isEnabled && item.quotaGroupId === group.id)) {
    return { providerRequests: 0, imported: false, reason: "api_football_quota_unavailable" as const };
  }
  const rows = await sql<{ external_id: string }[]>`
    select e.external_id
    from ingestion.external_entity_ids e
    join core.entity_registry er on er.id = e.canonical_entity_id
    join matches.matches m on m.id::text = er.metadata->>'matchId'
    where e.provider_code = 'api_football' and e.entity_kind = 'match'
      and not exists (select 1 from matches.match_events ev where ev.match_id = m.id)
    limit 20`;
  const externalId = rows.map((row) => row.external_id).find((id) => /^\d+$/.test(id) && !SKIPPED.has(id));
  if (!externalId) return { providerRequests: 0, imported: false, reason: "no_mapped_fixture_without_events" as const };
  const engine = createApiEngine({ store, retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } });
  const client = createApiFootballClient(engine);
  const result = await client.fixtureEvents(Number(externalId));
  const evidence = {
    finished: result.ok === true,
    providerRequests: 1,
    externalId,
    ok: result.ok === true,
    at: new Date().toISOString(),
  };
  writeFileSync(EVIDENCE, `${JSON.stringify(evidence, null, 2)}\n`);
  if (!result.ok) return { providerRequests: 1, imported: false, reason: "provider_request_failed" as const, externalId };
  const written = await persistResolvedFixture(sql, {
    fixtureExternalId: externalId,
    eventsPayload: result.data,
    statisticsPayload: { response: [] },
    lineupsPayload: { response: [] },
    playersPayload: { response: [] },
  });
  writeFileSync(EVIDENCE, `${JSON.stringify({ ...evidence, ...written }, null, 2)}\n`);
  return { providerRequests: 1, externalId, ...written };
}
