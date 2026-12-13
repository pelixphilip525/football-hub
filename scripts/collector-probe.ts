import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createApiEngine, createSqlStore } from "../src/lib/api-management";
import { openNeonWebsocketSql } from "../src/lib/db/neon-websocket-sql";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { loadLocalEnv } from "../src/lib/env/load-local";
import {
  COLLECTOR_PROBE_APPROVAL,
  COLLECTOR_PROBE_BUDGET,
  fixtureSampleSteps,
  fixedProbeSteps,
  PROBE_SKIPPED,
} from "../src/lib/ingestion/collector-probe-plan";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";
import { createStatsBombClient } from "../src/lib/providers/statsbomb/operations";

loadLocalEnv();

const EVIDENCE = path.join("docs", "ops", "phase16a6-probe-evidence.json");
const BUDGET = path.join("docs", "ops", "phase16a5-provider-verification-budget.json");

type Attempt = { id: string; provider: string; operation: string; ok: boolean; errorClass: string | null; results: number | null };

function fail(reason: string): never {
  console.log(JSON.stringify({ ok: false, externalHttp: 0, reason }));
  process.exit(2);
}

function resultCount(data: unknown): number | null {
  if (!data || typeof data !== "object" || !("response" in data)) return null;
  const response = (data as { response?: unknown }).response;
  return Array.isArray(response) ? response.length : null;
}

function dayRemaining(data: unknown): number | null {
  if (!data || typeof data !== "object") return null;
  const requests = (data as { response?: { requests?: { current?: unknown; limit_day?: unknown } } }).response?.requests;
  if (!requests || typeof requests.current !== "number" || typeof requests.limit_day !== "number") return null;
  return requests.limit_day - requests.current;
}

function finishedFixtureId(data: unknown): number | null {
  if (!data || typeof data !== "object" || !("response" in data)) return null;
  const response = (data as { response?: unknown }).response;
  if (!Array.isArray(response)) return null;
  for (const item of response) {
    if (!item || typeof item !== "object") continue;
    const fixture = (item as { fixture?: { id?: unknown; status?: { short?: unknown } } }).fixture;
    if (fixture?.status?.short === "FT" && typeof fixture.id === "number") return fixture.id;
  }
  return null;
}

async function main() {
  if (process.env.OWNER_COLLECTOR_PROBE_APPROVAL !== COLLECTOR_PROBE_APPROVAL) fail("approval_missing");
  if (existsSync(EVIDENCE)) {
    const prior = JSON.parse(readFileSync(EVIDENCE, "utf8")) as { finished?: boolean };
    if (prior.finished === true) {
      console.log(JSON.stringify({ ok: true, externalHttp: 0, reason: "probe_already_finished" }));
      return;
    }
  }
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) fail("database_urls_missing");
  const identity = parseEndpointIdentity(direct);
  if (!identity.hostFingerprint.replace("-pooler", "").startsWith("ep-blue-frog-bi1rmaxd") || identity.databaseName !== "neondb") {
    fail("wrong_target");
  }
  const sql = openNeonWebsocketSql(pooled);
  const store = createSqlStore(sql);
  const attempts: Attempt[] = [];
  let stopApiFootball = false;
  try {
    const groups = await store.listQuotaGroups("api_football");
    const credentials = await store.listCredentials("api_football");
    const group = groups.find((item) => item.sharedAllowance);
    const enabled = credentials.some((item) => item.isEnabled && group && item.quotaGroupId === group.id);
    if (!group || !enabled) fail("api_football_quota_unavailable");
    const engine = createApiEngine({
      store,
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    });
    const apiFootball = createApiFootballClient(engine);
    const statsbomb = createStatsBombClient(engine);
    const record = async (id: string, provider: Attempt["provider"], operation: string, run: () => Promise<{ ok: boolean; errorClass?: string; data?: unknown }>) => {
      if (attempts.length >= COLLECTOR_PROBE_BUDGET) return null;
      if (provider === "api_football" && stopApiFootball) return null;
      const result = await run();
      const attempt: Attempt = {
        id,
        provider,
        operation,
        ok: result.ok,
        errorClass: result.ok ? null : result.errorClass ?? "provider_error",
        results: result.ok ? resultCount(result.data) : null,
      };
      attempts.push(attempt);
      if (!result.ok && (attempt.errorClass === "rate_limited" || attempt.errorClass === "quota_exceeded")) stopApiFootball = true;
      return result;
    };

    const status = await record("af-status", "api_football", "status", () => apiFootball.status());
    const remaining = status?.ok ? dayRemaining(status.data) : null;
    if (remaining != null && remaining <= 0) stopApiFootball = true;

    const fixtures = await record("af-fixtures-pl-2024", "api_football", "fixtures", () => apiFootball.fixtures({ league: 39, season: 2024 }));
    const fixtureId = fixtures?.ok ? finishedFixtureId(fixtures.data) : null;
    if (fixtureId != null) {
      for (const step of fixtureSampleSteps(fixtureId)) {
        const call = step.operation === "fixture_events"
          ? () => apiFootball.fixtureEvents(fixtureId)
          : step.operation === "fixture_lineups"
            ? () => apiFootball.fixtureLineups(fixtureId)
            : step.operation === "fixture_statistics"
              ? () => apiFootball.fixtureStatistics(fixtureId)
              : () => apiFootball.fixturePlayers(fixtureId);
        await record(step.id, "api_football", step.operation, call);
      }
    }
    await record("af-squad-pl-2024", "api_football", "squads", () => apiFootball.squads(40));
    await record("af-players-pl-2024", "api_football", "players", () => apiFootball.players({ team: 40, season: 2024, page: 1 }));
    await record("af-coaches", "api_football", "coaches", () => apiFootball.coaches({ team: 40 }));
    await record("af-transfers", "api_football", "transfers", () => apiFootball.transfers({ team: 40 }));
    await record("sb-competitions", "statsbomb", "competitions", () => statsbomb.competitions());

    const evidence = {
      finished: true,
      productionImport: false,
      externalHttp: attempts.length,
      budget: COLLECTOR_PROBE_BUDGET,
      skipped: PROBE_SKIPPED,
      planned: fixedProbeSteps().map((step) => step.id),
      apiFootballDayRemainingAfterStatus: remaining,
      sampleFixtureId: fixtureId,
      attempts,
    };
    mkdirSync(path.dirname(EVIDENCE), { recursive: true });
    writeFileSync(EVIDENCE, `${JSON.stringify(evidence, null, 2)}\n`);
    const budget = JSON.parse(readFileSync(BUDGET, "utf8")) as Record<string, unknown>;
    budget.approved = true;
    budget.execute = true;
    budget.consumed = attempts.length;
    budget.productionImport = false;
    writeFileSync(BUDGET, `${JSON.stringify(budget, null, 2)}\n`);
    console.log(JSON.stringify({ ok: true, externalHttp: attempts.length, productionImport: false, sampleFixtureId: fixtureId }));
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "probe_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
