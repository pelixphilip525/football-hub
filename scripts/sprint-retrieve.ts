import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createApiEngine, createSqlStore } from "../src/lib/api-management";
import { openNeonWebsocketSql } from "../src/lib/db/neon-websocket-sql";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";

loadLocalEnv();

const BUDGET = 19;
const EVIDENCE = path.join("docs", "ops", "phase16a6-sprint-retrieval.json");
const DIR = path.join(".tmp", "football-sync", "responses", "sprint");

function fail(reason: string): never {
  console.log(JSON.stringify({ ok: false, externalHttp: 0, reason }));
  process.exit(2);
}

async function main() {
  if (process.env.OWNER_COLLECTOR_PROBE_APPROVAL !== "OWNER_COLLECTOR_PROBE_OK") fail("approval_missing");
  if (existsSync(EVIDENCE)) {
    const prior = JSON.parse(readFileSync(EVIDENCE, "utf8")) as { finished?: boolean; externalHttp?: number };
    if (prior.finished === true) {
      console.log(JSON.stringify({ ok: true, externalHttp: 0, reason: "sprint_already_finished", previous: prior.externalHttp ?? 0 }));
      return;
    }
  }
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) fail("database_urls_missing");
  const identity = parseEndpointIdentity(direct);
  if (!identity.hostFingerprint.replace("-pooler", "").startsWith("ep-blue-frog-bi1rmaxd") || identity.databaseName !== "neondb") fail("wrong_target");
  const sql = openNeonWebsocketSql(pooled);
  const store = createSqlStore(sql);
  const attempts: Array<{ id: string; ok: boolean; results: number | null }> = [];
  mkdirSync(DIR, { recursive: true });
  try {
    const groups = await store.listQuotaGroups("api_football");
    const credentials = await store.listCredentials("api_football");
    const group = groups.find((item) => item.sharedAllowance);
    if (!group || !credentials.some((item) => item.isEnabled && item.quotaGroupId === group.id)) fail("api_football_quota_unavailable");
    const mappings = await sql<{ n: number }[]>`select count(*)::int as n from ingestion.external_entity_ids where provider_code = 'api_football'`;
    const engine = createApiEngine({ store, retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 } });
    const client = createApiFootballClient(engine);
    const call = async (id: string, run: () => Promise<{ ok: boolean; data?: unknown; errorClass?: string }>) => {
      if (attempts.length >= BUDGET) return null;
      const result = await run();
      const response = result.ok && result.data && typeof result.data === "object" ? (result.data as { response?: unknown }).response : null;
      attempts.push({ id, ok: result.ok, results: Array.isArray(response) ? response.length : null });
      if (result.ok) writeFileSync(path.join(DIR, `${id}.json`), JSON.stringify({ id, payload: result.data }));
      if (!result.ok && (result.errorClass === "rate_limited" || result.errorClass === "quota_exceeded")) return null;
      return result.ok ? result.data : null;
    };
    const fixtures = await call("af-fixtures-pl-2023", () => client.fixtures({ league: 39, season: 2023 }));
    const list = fixtures && typeof fixtures === "object" && Array.isArray((fixtures as { response?: unknown }).response)
      ? (fixtures as { response: Array<{ fixture?: { id?: number; status?: { short?: string } }; teams?: { home?: { id?: number }; away?: { id?: number } } }> }).response
      : [];
    const finished = list.filter((item) => item.fixture?.status?.short === "FT" && typeof item.fixture.id === "number" && item.fixture.id !== 1208021);
    const sample = finished[0]?.fixture?.id ?? null;
    const teamId = finished[0]?.teams?.home?.id && finished[0].teams.home.id !== 40 ? finished[0].teams.home.id : null;
    if (sample != null) {
      await call(`af-events-${sample}`, () => client.fixtureEvents(sample));
      await call(`af-lineups-${sample}`, () => client.fixtureLineups(sample));
      await call(`af-statistics-${sample}`, () => client.fixtureStatistics(sample));
      await call(`af-players-${sample}`, () => client.fixturePlayers(sample));
    }
    const batch = finished.slice(0, 5).map((item) => item.fixture!.id).join("-");
    if (batch) await call("af-fixtures-ids", () => client.fixtures({ ids: batch }));
    await call("af-players-pl-2024-page2", () => client.players({ team: 40, season: 2024, page: 2 }));
    await call("af-standings-pl-2023", () => client.standings(39, 2023));
    if (teamId != null) {
      await call(`af-squad-${teamId}`, () => client.squads(teamId));
      await call(`af-coaches-${teamId}`, () => client.coaches({ team: teamId }));
      await call(`af-transfers-${teamId}`, () => client.transfers({ team: teamId }));
    }
    const evidence = {
      finished: true,
      productionImport: false,
      externalHttp: attempts.length,
      budget: BUDGET,
      apiFootballMappings: mappings[0]?.n ?? 0,
      sampleFixtureId: sample,
      attempts,
    };
    writeFileSync(EVIDENCE, `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(JSON.stringify({ ok: true, externalHttp: attempts.length, productionImport: false, apiFootballMappings: evidence.apiFootballMappings, sampleFixtureId: sample }));
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "retrieval_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
