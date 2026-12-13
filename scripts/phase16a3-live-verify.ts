import { writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { createApiEngine } from "../src/lib/api-management/engine";
import { createSqlStore } from "../src/lib/api-management/sql-store";
import type { HttpTransport } from "../src/lib/api-management/request-executor";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";
import { createFootballDataClient } from "../src/lib/providers/football-data/operations";

loadLocalEnv();

const WINDOW = { dateFrom: "2026-12-06", dateTo: "2026-12-12" };
const SEASON = 2025;

type Attempt = {
  provider: "football_data" | "api_football";
  endpoint: string;
  bucket: "planned" | "contingency";
  ok: boolean;
  statusCode: number | null;
  errorClass: string | null;
  summary: Record<string, unknown>;
  headers: Record<string, string>;
};

function redact(value: string) {
  return value.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]").replace(/\b[\w.+-]+@[\w.-]+\b/g, "[redacted]").slice(0, 180);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function headerSnapshot(headers: Headers) {
  const out: Record<string, string> = {};
  headers.forEach((headerValue, key) => {
    if (/^(x-ratelimit-|x-requests-|retry-after)/i.test(key)) out[key.toLowerCase()] = headerValue;
  });
  return out;
}

async function main() {
  if (process.env.OWNER_LIVE_VERIFY_APPROVAL !== "YES") {
    console.log(JSON.stringify({ ok: false, reason: "OWNER_LIVE_VERIFY_APPROVAL=YES is required" }));
    process.exit(2);
  }
  const permissions = JSON.parse(readFileSync("docs/ops/phase16a3-provider-permissions.json", "utf8")) as {
    providers: Array<{ provider: string; status: string }>;
  };
  for (const code of ["football_data", "api_football"]) {
    const row = permissions.providers.find((item) => item.provider === code);
    if (!row || (row.status !== "allowed" && row.status !== "allowed_with_conditions")) {
      console.log(JSON.stringify({ ok: false, reason: "permission-failed-closed", provider: code }));
      process.exit(2);
    }
  }

  const counts = { football_data: 0, api_football: 0, contingency: 0, total: 0 };
  const attempts: Attempt[] = [];
  let bucket: "planned" | "contingency" = "planned";
  let lastHeaders: Record<string, string> = {};
  const transport: HttpTransport = async (input, init) => {
    const url = input instanceof URL ? input : new URL(String(input));
    const provider = url.hostname === "api.football-data.org"
      ? "football_data"
      : url.hostname.endsWith("api-sports.io")
        ? "api_football"
        : null;
    if (!provider) throw new Error("Refusing a host outside the approved providers");
    if (counts[provider] >= 12 || counts.total >= 30 || (bucket === "contingency" && counts.contingency >= 6)) {
      throw new Error("verification budget exhausted");
    }
    counts[provider] += 1;
    counts.total += 1;
    if (bucket === "contingency") counts.contingency += 1;
    const response = await fetch(url, init);
    lastHeaders = headerSnapshot(response.headers);
    return response;
  };

  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) throw new Error("Production database URLs are missing");
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") {
      throw new Error("Refusing verification: database target is not production neondb");
    }
    const engine = createApiEngine({
      store: createSqlStore(primary.sql),
      transport,
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    });
    const footballData = createFootballDataClient(engine);
    const apiFootball = createApiFootballClient(engine);

    async function run(provider: Attempt["provider"], endpoint: string, call: () => Promise<{ ok: boolean; data?: unknown; errorClass?: string; statusCode?: number; message?: string }>, summarize: (data: unknown) => Record<string, unknown>) {
      lastHeaders = {};
      const result = await call();
      const attempt: Attempt = {
        provider,
        endpoint,
        bucket,
        ok: result.ok,
        statusCode: result.statusCode ?? null,
        errorClass: result.ok ? null : result.errorClass ?? "provider_error",
        summary: result.ok ? summarize(result.data) : { message: redact(result.message ?? "") },
        headers: lastHeaders,
      };
      attempts.push(attempt);
      return result;
    }

    const list = await run("football_data", "GET /competitions", () => footballData.competitions(), (data) => {
      const competitions = asRecord(data).competitions;
      const rows = Array.isArray(competitions) ? competitions.map((item) => asRecord(item)) : [];
      return {
        competitions: rows.length,
        codes: rows.map((item) => String(item.code ?? "")).filter(Boolean),
        seasons: rows.slice(0, 20).map((item) => {
          const season = asRecord(item.currentSeason);
          return { code: item.code ?? null, seasonId: season.id ?? null, startDate: season.startDate ?? null, endDate: season.endDate ?? null };
        }),
      };
    });
    const codes = new Set<string>(Array.isArray(list.ok ? asRecord(list.data).competitions : null)
      ? ((asRecord(list.data).competitions as unknown[]) ?? []).map((item) => String(asRecord(item).code ?? ""))
      : []);
    if (list.ok && codes.has("PL")) {
      await run("football_data", "GET /competitions/PL/matches", () => footballData.competitionMatches("PL", WINDOW), (data) => ({ matches: Array.isArray(asRecord(data).matches) ? (asRecord(data).matches as unknown[]).length : 0, ...WINDOW }));
      await run("football_data", "GET /competitions/PL/standings", () => footballData.competitionStandings("PL"), (data) => {
        const tables = Array.isArray(asRecord(data).standings) ? asRecord(data).standings as unknown[] : [];
        return { tables: tables.length, rows: tables.reduce<number>((sum, table) => sum + (Array.isArray(asRecord(table).table) ? (asRecord(table).table as unknown[]).length : 0), 0) };
      });
    }
    const secondary = ["PPL", "DED"].find((code) => codes.has(code));
    if (list.ok && secondary) {
      await run("football_data", `GET /competitions/${secondary}/matches`, () => footballData.competitionMatches(secondary, WINDOW), (data) => ({ competition: secondary, matches: Array.isArray(asRecord(data).matches) ? (asRecord(data).matches as unknown[]).length : 0, ...WINDOW }));
      await run("football_data", `GET /competitions/${secondary}/standings`, () => footballData.competitionStandings(secondary), (data) => ({ competition: secondary, tables: Array.isArray(asRecord(data).standings) ? (asRecord(data).standings as unknown[]).length : 0 }));
    }

    const status = await run("api_football", "GET /status", () => apiFootball.status(), (data) => {
      const response = asRecord(asRecord(data).response);
      const subscription = asRecord(response.subscription);
      const requests = asRecord(response.requests);
      return { plan: subscription.plan ?? null, active: subscription.active ?? null, requestsCurrent: requests.current ?? null, requestsLimitDay: requests.limit_day ?? null };
    });
    if (status.ok) {
      const leagueSummary = (data: unknown) => {
        const response = asRecord(data).response;
        const first = Array.isArray(response) ? asRecord(response[0]) : {};
        const seasons = Array.isArray(first.seasons) ? first.seasons.map((item) => asRecord(item)) : [];
        const current = seasons.find((item) => item.year === SEASON) ?? null;
        return { seasons: seasons.map((item) => item.year ?? null), coverage: current ? asRecord(current.coverage) : null };
      };
      const saudi = await run("api_football", "GET /leagues?id=307&season=2025", () => apiFootball.leagues({ id: 307, season: SEASON }), leagueSummary);
      let seasonForSamples = SEASON;
      if (!saudi.ok && counts.contingency < 6 && counts.api_football < 12 && counts.total < 30) {
        bucket = "contingency";
        const fallback = await run("api_football", "GET /leagues?id=307&season=2024", () => apiFootball.leagues({ id: 307, season: 2024 }), leagueSummary);
        bucket = "planned";
        if (fallback.ok) seasonForSamples = 2024;
      }
      if (saudi.ok || seasonForSamples === 2024) {
        let fixtureId: number | null = null;
        let teamId: number | null = null;
        const fixtures = await run("api_football", `GET /fixtures?league=307&season=${seasonForSamples}&next=1`, () => apiFootball.fixtures({ league: 307, season: seasonForSamples, next: 1 }), (data) => {
          const response = asRecord(data).response;
          const rows = Array.isArray(response) ? response.map((item) => asRecord(item)) : [];
          const first = rows[0] ?? {};
          fixtureId = Number(asRecord(first.fixture).id ?? 0) || null;
          teamId = Number(asRecord(asRecord(first.teams).home).id ?? 0) || null;
          return { results: rows.length, fixtureSampled: fixtureId != null, teamSampled: teamId != null };
        });
        await run("api_football", `GET /standings?league=307&season=${seasonForSamples}`, () => apiFootball.standings(307, seasonForSamples), (data) => {
          const response = asRecord(data).response;
          const first = Array.isArray(response) ? asRecord(response[0]) : {};
          const league = asRecord(first.league);
          const tables = Array.isArray(league.standings) ? league.standings as unknown[] : [];
          return { tables: tables.length };
        });
        if (fixtures.ok && fixtureId) {
          const id = fixtureId;
          await run("api_football", "GET /fixtures/events", () => apiFootball.fixtureEvents(id), (data) => ({ results: Array.isArray(asRecord(data).response) ? (asRecord(data).response as unknown[]).length : 0 }));
          await run("api_football", "GET /fixtures/lineups", () => apiFootball.fixtureLineups(id), (data) => ({ results: Array.isArray(asRecord(data).response) ? (asRecord(data).response as unknown[]).length : 0 }));
          await run("api_football", "GET /fixtures/statistics", () => apiFootball.fixtureStatistics(id), (data) => ({ results: Array.isArray(asRecord(data).response) ? (asRecord(data).response as unknown[]).length : 0 }));
        }
        if (fixtures.ok && teamId) {
          const id = teamId;
          await run("api_football", "GET /players/squads", () => apiFootball.squads(id), (data) => {
            const response = asRecord(data).response;
            const first = Array.isArray(response) ? asRecord(response[0]) : {};
            return { players: Array.isArray(first.players) ? (first.players as unknown[]).length : 0 };
          });
          await run("api_football", "GET /transfers", () => apiFootball.transfers({ team: id }), (data) => ({ results: Array.isArray(asRecord(data).response) ? (asRecord(data).response as unknown[]).length : 0 }));
        }
      }
      await run("api_football", "GET /leagues?id=39&season=2025", () => apiFootball.leagues({ id: 39, season: SEASON }), leagueSummary);
    }

    const evidence = {
      verifiedOn: "2026-12-12",
      rawResponsesRetained: false,
      productionFootballWrites: false,
      requests: counts,
      attempts,
    };
    writeFileSync("docs/ops/phase16a3-live-verify.json", `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(JSON.stringify({ ok: attempts.every((item) => item.ok), requests: counts, attempts: attempts.map((item) => ({ provider: item.provider, endpoint: item.endpoint, bucket: item.bucket, ok: item.ok, errorClass: item.errorClass, summary: item.summary, headers: item.headers })) }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? redact(error.message) : "verification failed";
  console.log(JSON.stringify({ ok: false, reason: message }));
  process.exit(1);
});
