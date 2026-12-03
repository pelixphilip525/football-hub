/**
 * Discover and retrieve Brazilian and Saudi historical fixtures.
 * Reuses retained OpenFootball tree. Uses the API engine for FD and AF.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createApiEngine,
  createSqlStore,
  syncCredentialsFromEnv,
} from "../src/lib/api-management";
import { createFootballDataClient } from "../src/lib/providers/football-data/operations";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { assertAllPhase64cApprovals } from "./phase64c/approvals";
import {
  AF_BRAZIL_LEAGUE_CANDIDATE,
  AF_SAUDI_LEAGUE,
  BRAZIL_YEARS,
  FD_BRAZIL_CODE,
  PHASE64C_MAX_EXTERNAL_REQUESTS,
  PHASE64C_MAX_SEASON_DATASETS,
  SAUDI_PROVIDER_SEASONS,
} from "./phase64c/scope";
import { mapBrazilCalendarSeason, mapSaudiFromFixtureSpan } from "./phase64c/seasons";

const CACHE = join(process.cwd(), ".tmp", "phase64c");
const OPS = join(process.cwd(), "docs", "ops");
const ACCOUNTING = join(OPS, "phase64c-request-accounting.json");
const OF_TREE = join(process.cwd(), ".tmp", "phase64b-of", "tree.json");

type Acc = {
  discovery: number;
  retrieval: number;
  failed: number;
  retries: number;
  testRequests: number;
  quotaBlocked: number;
};

type Norm = {
  kickoffAt: string;
  kickoffPrecision: "exact" | "date";
  team1: string;
  team2: string;
  homeProviderId: string | null;
  awayProviderId: string | null;
  homeFt: number | null;
  awayFt: number | null;
  status: string;
  externalId: string;
  roundName: string | null;
  provider: string;
};

function loadAcc(): Acc {
  if (!existsSync(ACCOUNTING)) {
    return { discovery: 0, retrieval: 0, failed: 0, retries: 0, testRequests: 0, quotaBlocked: 0 };
  }
  return JSON.parse(readFileSync(ACCOUNTING, "utf8")) as Acc;
}

function spent(acc: Acc) {
  return acc.discovery + acc.retrieval + acc.retries + acc.testRequests;
}

function sha(body: string) {
  return createHash("sha256").update(body).digest("hex");
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function mapStatus(raw: string): string {
  const s = raw.toUpperCase();
  if (["FINISHED", "FT", "AET", "PEN", "AWARDED"].includes(s)) return "finished";
  if (["POSTPONED", "PST"].includes(s)) return "postponed";
  if (["CANCELLED", "CANC", "CAN"].includes(s)) return "cancelled";
  if (["ABANDONED", "ABD"].includes(s)) return "abandoned";
  if (["SUSPENDED", "SUSP", "INT"].includes(s)) return "suspended";
  if (["SCHEDULED", "TIMED", "NS", "TBD"].includes(s)) return "scheduled";
  return "scheduled";
}

async function main() {
  assertAllPhase64cApprovals();
  const acc = loadAcc();
  await mkdir(CACHE, { recursive: true });
  await mkdir(OPS, { recursive: true });
  const datasets: Record<string, unknown>[] = existsSync(join(OPS, "phase64c-dataset-inventory.json"))
    ? ((JSON.parse(await readFile(join(OPS, "phase64c-dataset-inventory.json"), "utf8")) as {
        datasets?: Record<string, unknown>[];
      }).datasets ?? []).filter(
        (d) => !String(d.message ?? "").includes("CONNECTION_CLOSED"),
      )
    : [];
  const already = new Set(
    datasets
      .filter((d) => d.provider && d.providerSeason != null)
      .map((d) => `${d.provider}:${d.competition}:${d.providerSeason}`),
  );

  const treePaths = existsSync(OF_TREE)
    ? new Set(JSON.parse(await readFile(OF_TREE, "utf8")) as string[])
    : new Set<string>();
  const ofHits = [...treePaths].filter((p) => /\/(br|sa)\.1\.json$/i.test(p));
  if (!datasets.some((d) => d.competition === "inventory")) datasets.push({
    provider: "openfootball",
    competition: "inventory",
    available: ofHits.length > 0,
    retainedTree: existsSync(OF_TREE),
    matchingPaths: ofHits,
    license: "not assumed; football.json CC0 does not prove other repositories",
    note: ofHits.length
      ? "paths present"
      : "Retained football.json tree has no br.1 or sa.1. No repeat tree request.",
  });

  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: process.env.DATABASE_URL!,
    directUrl: process.env.DATABASE_DIRECT_URL!,
  });
  const store = createSqlStore(primary.sql);
  await syncCredentialsFromEnv(store, process.env);
  let external = spent(acc);
  const transport: typeof fetch = async (input, init) => {
    if (external >= PHASE64C_MAX_EXTERNAL_REQUESTS) {
      acc.quotaBlocked += 1;
      throw new Error("phase64c request budget exhausted");
    }
    external += 1;
    acc.retrieval += 1;
    return fetch(input, init);
  };
  const engineOpts = {
    store,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    transport,
  };
  const fd = createFootballDataClient(createApiEngine(engineOpts));
  const af = createApiFootballClient(createApiEngine(engineOpts));

  function summarize(rows: Norm[], meta: Record<string, unknown>): Record<string, unknown> {
    const teams = new Set(rows.flatMap((r) => [r.team1, r.team2]));
    const ext = new Set<string>();
    let dup = 0;
    for (const r of rows) {
      if (ext.has(r.externalId)) dup += 1;
      ext.add(r.externalId);
    }
    const withFt = rows.filter((r) => r.homeFt != null && r.awayFt != null).length;
    return {
      ...meta,
      rawMatchCount: rows.length,
      validNormalized: rows.length,
      uniqueTeams: teams.size,
      fixturesWithFt: withFt,
      fixturesWithoutFt: rows.length - withFt,
      duplicateSourceRecords: dup,
      invalidRecords: rows.filter((r) => r.team1 === r.team2).length,
      statusCoverage: [...new Set(rows.map((r) => r.status))],
      precisionCoverage: [...new Set(rows.map((r) => r.kickoffPrecision))],
      stageCoverage: [...new Set(rows.map((r) => r.roundName).filter(Boolean))],
      expectedNewMatches: rows.length,
      expectedUnchanged: 0,
    };
  }

  let datasetCount = datasets.filter((d) => d.available && d.competition !== "inventory").length;
  for (const year of BRAZIL_YEARS) {
    if (datasetCount >= PHASE64C_MAX_SEASON_DATASETS) break;
    if (already.has(`football_data:Brasileirão Série A:${year}`)) continue;
    const cacheFile = join(CACHE, `fd-bsa-${year}.json`);
    let body: string;
    let fromCache = false;
    if (existsSync(cacheFile)) {
      body = await readFile(cacheFile, "utf8");
      fromCache = true;
    } else {
      const res = await fd.competitionMatches(FD_BRAZIL_CODE, { season: year });
      if (!res.ok) {
        acc.failed += 1;
        const message = "message" in res ? String(res.message) : "request_failed";
        const restricted = /restrict|not available|403|404/i.test(message);
        datasets.push({
          provider: "football_data",
          competition: "Brasileirão Série A",
          providerSeason: year,
          available: false,
          restricted,
          message,
        });
        if (restricted) continue;
        continue;
      }
      body = JSON.stringify(res.data);
      await writeFile(cacheFile, body);
    }
    const payload = JSON.parse(body) as { matches?: unknown[] };
    const matches = Array.isArray(payload.matches) ? payload.matches : [];
    const rows: Norm[] = [];
    for (const item of matches) {
      const m = asRecord(item);
      if (!m) continue;
      const home = asRecord(m.homeTeam);
      const away = asRecord(m.awayTeam);
      const score = asRecord(m.score);
      const ft = asRecord(score?.fullTime);
      const utc = m.utcDate != null ? String(m.utcDate) : null;
      if (!home?.name || !away?.name || !utc) continue;
      const status = mapStatus(String(m.status ?? "SCHEDULED"));
      const homeFt = ft?.home == null ? null : Number(ft.home);
      const awayFt = ft?.away == null ? null : Number(ft.away);
      rows.push({
        kickoffAt: new Date(utc).toISOString(),
        kickoffPrecision: "exact",
        team1: String(home.name),
        team2: String(away.name),
        homeProviderId: home.id != null ? `fd:${home.id}` : null,
        awayProviderId: away.id != null ? `fd:${away.id}` : null,
        homeFt: Number.isFinite(homeFt) ? homeFt : null,
        awayFt: Number.isFinite(awayFt) ? awayFt : null,
        status,
        externalId: `fd:${m.id}`,
        roundName: m.matchday != null ? `Matchday ${m.matchday}` : null,
        provider: "football_data",
      });
    }
    const season = mapBrazilCalendarSeason(year);
    const record = summarize(rows, {
      provider: "football_data",
      competition: "Brasileirão Série A",
      sourceUrl: `https://api.football-data.org/v4/competitions/BSA/matches?season=${year}`,
      license: "Football-Data.org terms; free-tier competition BSA",
      providerSeason: year,
      canonicalSeason: season,
      sha256: sha(body),
      fromCache,
      available: rows.length > 0 && Boolean(season),
      retrievedAt: new Date().toISOString(),
    });
    if (record.available) {
      await writeFile(join(CACHE, `norm-bsa-${year}.json`), JSON.stringify(rows));
      datasetCount += 1;
    }
    datasets.push(record);
  }

  if (
    datasetCount < PHASE64C_MAX_SEASON_DATASETS &&
    !already.has("api_football:Brasileirão Série A:2022") &&
    datasets.some(
      (d) =>
        d.provider === "football_data" &&
        d.providerSeason === 2022 &&
        d.available === false,
    )
  ) {
    const res = await af.fixtures({ league: AF_BRAZIL_LEAGUE_CANDIDATE, season: 2022 });
    if (!res.ok) {
      acc.failed += 1;
      datasets.push({
        provider: "api_football",
        competition: "Brasileirão Série A",
        providerSeason: 2022,
        leagueId: AF_BRAZIL_LEAGUE_CANDIDATE,
        available: false,
        message: "message" in res ? String(res.message) : "request_failed",
      });
    } else {
      const body = JSON.stringify(res.data);
      await writeFile(join(CACHE, "af-br-2022.json"), body);
      const payload = JSON.parse(body) as { response?: unknown[] };
      const rows: Norm[] = [];
      let leagueName = "";
      let country = "";
      for (const item of payload.response ?? []) {
        const m = asRecord(item);
        const league = asRecord(m?.league);
        leagueName = leagueName || String(league?.name ?? "");
        country = country || String(league?.country ?? "");
        const fixture = asRecord(m?.fixture);
        const teams = asRecord(m?.teams);
        const home = asRecord(teams?.home);
        const away = asRecord(teams?.away);
        const goals = asRecord(m?.goals);
        const status = asRecord(fixture?.status);
        const kickoff = fixture?.date != null ? String(fixture.date) : null;
        if (!home?.name || !away?.name || !kickoff || fixture?.id == null) continue;
        const mapped = mapStatus(String(status?.short ?? "NS"));
        const homeFt = goals?.home == null ? null : Number(goals.home);
        const awayFt = goals?.away == null ? null : Number(goals.away);
        rows.push({
          kickoffAt: new Date(kickoff).toISOString(),
          kickoffPrecision: "exact",
          team1: String(home.name),
          team2: String(away.name),
          homeProviderId: home.id != null ? `af:${home.id}` : null,
          awayProviderId: away.id != null ? `af:${away.id}` : null,
          homeFt: mapped === "finished" && Number.isFinite(homeFt) ? homeFt : null,
          awayFt: mapped === "finished" && Number.isFinite(awayFt) ? awayFt : null,
          status: mapped,
          externalId: `af:${fixture.id}`,
          roundName: league?.round != null ? String(league.round) : null,
          provider: "api_football",
        });
      }
      const identityOk = /serie a/i.test(leagueName) && /brazil/i.test(country);
      const record = summarize(rows, {
        provider: "api_football",
        competition: "Brasileirão Série A",
        providerSeason: 2022,
        leagueId: AF_BRAZIL_LEAGUE_CANDIDATE,
        leagueName,
        country,
        canonicalSeason: mapBrazilCalendarSeason(2022),
        sha256: sha(body),
        available: identityOk && rows.length > 0,
        license: "API-Sports terms; free plan 2022-2024",
        sourceUrl: "https://v3.football.api-sports.io/fixtures?league=71&season=2022",
        retrievedAt: new Date().toISOString(),
      });
      if (record.available) {
        await writeFile(join(CACHE, "norm-bsa-af-2022.json"), JSON.stringify(rows));
        datasetCount += 1;
      }
      datasets.push(record);
    }
  }

  for (const seasonYear of SAUDI_PROVIDER_SEASONS) {
    if (datasetCount >= PHASE64C_MAX_SEASON_DATASETS) break;
    if (already.has(`api_football:Saudi Pro League:${seasonYear}`)) continue;
    const cacheFile = join(CACHE, `af-sa-${seasonYear}.json`);
    let body: string;
    let fromCache = false;
    if (existsSync(cacheFile)) {
      body = await readFile(cacheFile, "utf8");
      fromCache = true;
    } else {
      const res = await af.fixtures({ league: AF_SAUDI_LEAGUE, season: seasonYear });
      if (!res.ok) {
        acc.failed += 1;
        const message = "message" in res ? String(res.message) : "request_failed";
        datasets.push({
          provider: "api_football",
          competition: "Saudi Pro League",
          providerSeason: seasonYear,
          leagueId: AF_SAUDI_LEAGUE,
          available: false,
          restricted: /plan|not available|season/i.test(message),
          message,
        });
        continue;
      }
      body = JSON.stringify(res.data);
      await writeFile(cacheFile, body);
    }
    const payload = JSON.parse(body) as { response?: unknown[]; results?: number; errors?: unknown };
    const items = Array.isArray(payload.response) ? payload.response : [];
    const rows: Norm[] = [];
    for (const item of items) {
      const m = asRecord(item);
      const fixture = asRecord(m?.fixture);
      const teams = asRecord(m?.teams);
      const home = asRecord(teams?.home);
      const away = asRecord(teams?.away);
      const goals = asRecord(m?.goals);
      const league = asRecord(m?.league);
      const status = asRecord(fixture?.status);
      const kickoff = fixture?.date != null ? String(fixture.date) : null;
      if (!home?.name || !away?.name || !kickoff || fixture?.id == null) continue;
      const short = String(status?.short ?? "NS");
      const mapped = mapStatus(short);
      const homeFt = goals?.home == null ? null : Number(goals.home);
      const awayFt = goals?.away == null ? null : Number(goals.away);
      rows.push({
        kickoffAt: new Date(kickoff).toISOString(),
        kickoffPrecision: "exact",
        team1: String(home.name),
        team2: String(away.name),
        homeProviderId: home.id != null ? `af:${home.id}` : null,
        awayProviderId: away.id != null ? `af:${away.id}` : null,
        homeFt: mapped === "finished" && Number.isFinite(homeFt) ? homeFt : null,
        awayFt: mapped === "finished" && Number.isFinite(awayFt) ? awayFt : null,
        status: mapped,
        externalId: `af:${fixture.id}`,
        roundName: league?.round != null ? String(league.round) : null,
        provider: "api_football",
      });
    }
    const span = mapSaudiFromFixtureSpan({
      providerSeason: seasonYear,
      kickoffIsos: rows.map((r) => r.kickoffAt),
    });
    const record = summarize(rows, {
      provider: "api_football",
      competition: "Saudi Pro League",
      sourceUrl: `https://v3.football.api-sports.io/fixtures?league=${AF_SAUDI_LEAGUE}&season=${seasonYear}`,
      license: "API-Sports terms; free plan historical seasons previously observed 2022-2024",
      providerSeason: seasonYear,
      leagueId: AF_SAUDI_LEAGUE,
      canonicalSeason: span,
      sha256: sha(body),
      fromCache,
      available: rows.length > 0 && span.verified,
      providerResults: payload.results ?? rows.length,
      retrievedAt: new Date().toISOString(),
      brazilLeagueNotRequested: AF_BRAZIL_LEAGUE_CANDIDATE,
    });
    if (record.available) {
      await writeFile(join(CACHE, `norm-sa-${seasonYear}.json`), JSON.stringify(rows));
      datasetCount += 1;
    }
    datasets.push(record);
  }

  const inventory = {
    ok: datasets.some((d) => d.available && d.competition !== "inventory"),
    phase: "6.4c",
    requests: acc,
    remainingBudget: PHASE64C_MAX_EXTERNAL_REQUESTS - spent(acc),
    datasets,
  };
  await writeFile(join(OPS, "phase64c-dataset-inventory.json"), JSON.stringify(inventory, null, 2));
  await writeFile(ACCOUNTING, JSON.stringify(acc, null, 2));
  console.log(
    JSON.stringify(
      {
        ok: inventory.ok,
        remaining: inventory.remainingBudget,
        requests: acc,
        available: datasets
          .filter((d) => d.available && d.competition !== "inventory")
          .map((d) => ({
            c: d.competition,
            season: d.providerSeason,
            n: d.rawMatchCount,
            canonical: d.canonicalSeason,
          })),
      },
      null,
      2,
    ),
  );
  await primary.end();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
