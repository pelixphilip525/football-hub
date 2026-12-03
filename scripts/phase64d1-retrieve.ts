/**
 * Discover UEFA club-competition fixtures.
 * Reuses the retained OpenFootball tree. One source per competition-season.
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
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { assertAllPhase64d1Approvals } from "./phase64d1/approvals";
import {
  APPROVED_COMPETITIONS,
  APPROVED_SEASON_STARTS,
  OF_LICENSE,
  OF_REVISION,
  PHASE64D1_MAX_DATASETS,
  PHASE64D1_MAX_EXTERNAL_REQUESTS,
  PHASE64D1_MAX_SEASONS_PER_COMPETITION,
} from "./phase64d1/scope";
import {
  classifyStage,
  parseFootballDataScore,
  parseOpenFootballScore,
  seasonLabelFromSpan,
} from "./phase64d1/semantics";

const CACHE = join(process.cwd(), ".tmp", "phase64d1");
const OPS = join(process.cwd(), "docs", "ops");
const ACCOUNTING = join(OPS, "phase64d1-request-accounting.json");
const OF_TREE = join(process.cwd(), ".tmp", "phase64b-of", "tree.json");

type Acc = {
  discovery: number;
  retrieval: number;
  failed: number;
  retries: number;
  testRequests: number;
  quotaBlocked: number;
};

export type Norm = {
  kickoffAt: string;
  kickoffPrecision: "exact" | "date";
  team1: string;
  team2: string;
  homeCountry: string | null;
  awayCountry: string | null;
  homeProviderId: string | null;
  awayProviderId: string | null;
  homeFt: number | null;
  awayFt: number | null;
  homeEt: number | null;
  awayEt: number | null;
  homePen: number | null;
  awayPen: number | null;
  ambiguousScore: boolean;
  status: string;
  externalId: string;
  roundName: string | null;
  stage: string;
  neutral: boolean;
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
function mapStatus(raw: string, hasFt: boolean): string {
  const s = raw.toUpperCase();
  if (["FINISHED", "FT", "AWARDED", "AET", "PEN"].includes(s)) return hasFt ? "finished" : "scheduled";
  if (["POSTPONED", "PST"].includes(s)) return "postponed";
  if (["CANCELLED", "CANC"].includes(s)) return "cancelled";
  if (["ABANDONED", "ABD"].includes(s)) return "abandoned";
  if (["SUSPENDED", "SUSP"].includes(s)) return "suspended";
  return "scheduled";
}

function coverage(rows: Norm[]) {
  const stages = rows.map((r) => r.stage);
  const count = (stage: string) => stages.filter((s) => s === stage).length;
  return {
    rawMatchCount: rows.length,
    validNormalized: rows.filter((r) => !r.ambiguousScore).length,
    uniqueTeams: new Set(rows.flatMap((r) => [r.team1, r.team2])).size,
    qualification: count("qualification"),
    group: count("group"),
    leaguePhase: count("league_phase"),
    knockout: stages.filter((s) => ["playoff", "round_of_16", "quarterfinal", "semifinal", "knockout"].includes(s)).length,
    final: count("final"),
    otherStage: count("other") + count("unspecified"),
    fixturesWithFt: rows.filter((r) => r.homeFt != null && r.awayFt != null).length,
    extraTime: rows.filter((r) => r.homeEt != null).length,
    penalties: rows.filter((r) => r.homePen != null).length,
    ambiguousScores: rows.filter((r) => r.ambiguousScore).length,
    precision: [...new Set(rows.map((r) => r.kickoffPrecision))],
    rounds: [...new Set(rows.map((r) => r.roundName).filter(Boolean))],
  };
}

async function main() {
  assertAllPhase64d1Approvals();
  const acc = loadAcc();
  await mkdir(CACHE, { recursive: true });
  await mkdir(OPS, { recursive: true });
  const datasets: Record<string, unknown>[] = existsSync(join(OPS, "phase64d1-dataset-inventory.json"))
    ? ((JSON.parse(await readFile(join(OPS, "phase64d1-dataset-inventory.json"), "utf8")) as {
        datasets?: Record<string, unknown>[];
      }).datasets ?? [])
    : [];
  const already = new Set(
    datasets
      .filter((d) => d.provider && d.competition && d.providerSeason != null)
      .map((d) => `${d.provider}:${d.competition}:${d.providerSeason}`),
  );
  const tree = existsSync(OF_TREE) ? (JSON.parse(await readFile(OF_TREE, "utf8")) as string[]) : [];
  const ofPaths = tree.filter((p) => /uefa\.|conference|europa/i.test(p));
  const inScopeOf = ofPaths.filter((p) =>
    APPROVED_SEASON_STARTS.some((y) => p.startsWith(`${y}-${String(y + 1).slice(-2)}/`)),
  );
  if (!datasets.some((d) => d.competition === "openfootball-inventory")) {
    datasets.push({
      provider: "openfootball",
      competition: "openfootball-inventory",
      revision: OF_REVISION,
      license: OF_LICENSE,
      allUefaPaths: ofPaths,
      inScopePaths: inScopeOf,
      outOfScopePaths: ofPaths.filter((p) => !inScopeOf.includes(p)),
      note: "Paths outside 2021-22 through 2025-26 are not downloaded.",
    });
  }

  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: process.env.DATABASE_URL!,
    directUrl: process.env.DATABASE_DIRECT_URL!,
  });
  const store = createSqlStore(primary.sql);
  await syncCredentialsFromEnv(store, process.env);
  let external = spent(acc);
  const transport: typeof fetch = async (input, init) => {
    if (external >= PHASE64D1_MAX_EXTERNAL_REQUESTS) {
      acc.quotaBlocked += 1;
      throw new Error("phase64d1 request budget exhausted");
    }
    external += 1;
    acc.retrieval += 1;
    const res = await fetch(input, init);
    if (!res.ok) acc.failed += 1;
    return res;
  };
  const fd = createFootballDataClient(
    createApiEngine({
      store,
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
      transport,
    }),
  );

  let datasetCount = datasets.filter((d) => d.available === true).length;
  const perComp = new Map<string, number>();

  for (const path of inScopeOf) {
    if (datasetCount >= PHASE64D1_MAX_DATASETS) break;
    const file = path.split("/").pop() ?? "";
    const comp = APPROVED_COMPETITIONS.find((c) => c.ofFile === file);
    const folder = path.split("/")[0] ?? "";
    const start = Number(folder.slice(0, 4));
    if (!comp || already.has(`openfootball:${comp.name}:${folder}`)) continue;
    const cacheFile = join(CACHE, `of-${file.replace(".json", "")}-${folder}.json`);
    let body: string;
    if (existsSync(cacheFile)) body = await readFile(cacheFile, "utf8");
    else {
      const url = `https://raw.githubusercontent.com/openfootball/football.json/${OF_REVISION}/${path}`;
      const res = await fetch(url);
      external += 1;
      acc.retrieval += 1;
      if (!res.ok) {
        acc.failed += 1;
        datasets.push({ provider: "openfootball", competition: comp.name, providerSeason: folder, available: false, message: `HTTP ${res.status}` });
        continue;
      }
      body = await res.text();
      await writeFile(cacheFile, body);
    }
    const payload = JSON.parse(body) as { matches?: unknown[]; rounds?: unknown[] };
    const rows: Norm[] = [];
    const push = (item: unknown, roundName: string | null) => {
      const m = asRecord(item);
      if (!m) return;
      const team1 = String(m.team1 ?? "").trim();
      const team2 = String(m.team2 ?? "").trim();
      const date = m.date != null ? String(m.date).slice(0, 10) : null;
      if (!team1 || !team2 || !date) return;
      const scores = parseOpenFootballScore(m.score);
      const round = roundName ?? (m.round != null ? String(m.round) : null);
      rows.push({
        kickoffAt: `${date}T00:00:00.000Z`,
        kickoffPrecision: "date",
        team1,
        team2,
        homeCountry: null,
        awayCountry: null,
        homeProviderId: null,
        awayProviderId: null,
        ...scores,
        status: scores.homeFt != null ? "finished" : "scheduled",
        externalId: `of:${date}:${team1}:${team2}:${round ?? ""}`,
        roundName: round,
        stage: classifyStage(round),
        neutral: m.ground === "neutral" || m.neutral === true,
        provider: "openfootball",
        ambiguousScore: scores.ambiguous,
      });
    };
    for (const item of payload.matches ?? []) push(item, null);
    for (const round of payload.rounds ?? []) {
      const r = asRecord(round);
      const name = r?.name != null ? String(r.name) : null;
      for (const item of (r?.matches as unknown[]) ?? []) push(item, name);
    }
    const hasFinal = rows.some((r) => r.stage === "final");
    const hasMain = rows.some((r) => r.stage === "league_phase" || r.stage === "group");
    const importable = rows.filter((r) => !r.ambiguousScore);
    const record = {
      provider: "openfootball",
      competition: comp.name,
      providerSeason: folder,
      canonicalSeason: { label: folder.replace("-", "/"), startYear: start, endYear: start + 1, folder, verified: true },
      sourceUrl: `https://raw.githubusercontent.com/openfootball/football.json/${OF_REVISION}/${path}`,
      revision: OF_REVISION,
      license: OF_LICENSE,
      sha256: sha(body),
      retrievedAt: new Date().toISOString(),
      available: hasFinal && hasMain && importable.length > 0,
      partial: !(hasFinal && hasMain),
      ...coverage(rows),
    };
    if (record.available) {
      await writeFile(join(CACHE, `norm-of-${comp.slug}-${folder}.json`), JSON.stringify(importable));
      datasetCount += 1;
      perComp.set(comp.name, (perComp.get(comp.name) ?? 0) + 1);
      already.add(`openfootball:${comp.name}:${folder}`);
    }
    datasets.push(record);
  }

  const list = await fd.competitions();
  const comps = list.ok ? ((asRecord(list.data)?.competitions as unknown[]) ?? []) : [];
  const wanted = new Map<string, { code: string; name: string }>();
  for (const item of comps) {
    const c = asRecord(item);
    const name = String(c?.name ?? "");
    const code = String(c?.code ?? "");
    const approved = APPROVED_COMPETITIONS.find((a) => a.name === name);
    if (approved && code) wanted.set(approved.name, { code, name });
  }
  datasets.push({
    provider: "football_data",
    competition: "competition-list",
    available: list.ok,
    matched: [...wanted.values()],
    license: "Football-Data.org terms; attribution required; not unrestricted redistribution",
    message: list.ok ? null : ("message" in list ? String(list.message) : "list_failed"),
  });

  for (const spec of APPROVED_COMPETITIONS) {
    const found = wanted.get(spec.name);
    if (!found) {
      datasets.push({ provider: "football_data", competition: spec.name, available: false, message: "not on the returned competition list" });
      continue;
    }
    let seasons = 0;
    for (const year of APPROVED_SEASON_STARTS) {
      if (datasetCount >= PHASE64D1_MAX_DATASETS || seasons >= PHASE64D1_MAX_SEASONS_PER_COMPETITION) break;
      if (already.has(`football_data:${spec.name}:${year}`)) continue;
      if (already.has(`openfootball:${spec.name}:${year}-${String(year + 1).slice(-2)}`)) continue;
      const res = await fd.competitionMatches(found.code, { season: year });
      if (!res.ok) {
        const message = "message" in res ? String(res.message) : "request_failed";
        datasets.push({
          provider: "football_data",
          competition: spec.name,
          code: found.code,
          providerSeason: year,
          available: false,
          restricted: /403|404|restrict|not available/i.test(message),
          message,
        });
        if (/403|404|restrict/i.test(message)) continue;
        continue;
      }
      const body = JSON.stringify(res.data);
      await writeFile(join(CACHE, `fd-${found.code}-${year}.json`), body);
      const matches = (asRecord(res.data)?.matches as unknown[]) ?? [];
      const rows: Norm[] = [];
      for (const item of matches) {
        const m = asRecord(item);
        if (!m) continue;
        const home = asRecord(m.homeTeam);
        const away = asRecord(m.awayTeam);
        const utc = m.utcDate != null ? String(m.utcDate) : null;
        if (!home?.name || !away?.name || !utc || m.id == null) continue;
        const scores = parseFootballDataScore(m.score);
        const round = m.stage != null ? String(m.stage) : m.matchday != null ? `Matchday ${m.matchday}` : null;
        if (scores.ambiguous) continue;
        rows.push({
          kickoffAt: new Date(utc).toISOString(),
          kickoffPrecision: "exact",
          team1: String(home.name),
          team2: String(away.name),
          homeCountry: asRecord(home.area)?.name != null ? String(asRecord(home.area)?.name) : null,
          awayCountry: asRecord(away.area)?.name != null ? String(asRecord(away.area)?.name) : null,
          homeProviderId: home.id != null ? `fd:${home.id}` : null,
          awayProviderId: away.id != null ? `fd:${away.id}` : null,
          homeFt: scores.homeFt,
          awayFt: scores.awayFt,
          homeEt: scores.homeEt,
          awayEt: scores.awayEt,
          homePen: scores.homePen,
          awayPen: scores.awayPen,
          ambiguousScore: false,
          status: mapStatus(String(m.status ?? "SCHEDULED"), scores.homeFt != null),
          externalId: `fd:${m.id}`,
          roundName: round,
          stage: classifyStage(round),
          neutral: false,
          provider: "football_data",
        });
      }
      const canonical = seasonLabelFromSpan(year, rows.map((r) => r.kickoffAt));
      const record = {
        provider: "football_data",
        competition: spec.name,
        code: found.code,
        providerSeason: year,
        canonicalSeason: canonical,
        sourceUrl: `https://api.football-data.org/v4/competitions/${found.code}/matches?season=${year}`,
        license: "Football-Data.org terms; attribution required",
        sha256: sha(body),
        retrievedAt: new Date().toISOString(),
        available: canonical.verified === true && rows.length > 0,
        ...coverage(rows),
      };
      if (record.available) {
        await writeFile(join(CACHE, `norm-fd-${spec.slug}-${year}.json`), JSON.stringify(rows));
        datasetCount += 1;
        seasons += 1;
      }
      datasets.push(record);
      already.add(`football_data:${spec.name}:${year}`);
    }
  }

  await primary.end();
  const requests = { ...acc };
  await writeFile(ACCOUNTING, JSON.stringify(requests, null, 2));
  const inventory = {
    ok: datasets.some((d) => d.available === true),
    phase: "6.4d.1",
    requests,
    remainingBudget: PHASE64D1_MAX_EXTERNAL_REQUESTS - spent(requests),
    apiFootballNotRequested: "Used only if Football-Data.org does not cover a competition. Not requested while FD responses are still being evaluated in this run.",
    datasets,
  };
  await writeFile(join(OPS, "phase64d1-dataset-inventory.json"), JSON.stringify(inventory, null, 2));
  await writeFile(
    join(OPS, "phase64d1-score-semantics-audit.json"),
    JSON.stringify(
      {
        phase: "6.4d.1",
        footballData: "fullTime is regulation. extraTime is stored only when each side is at least the regulation score. penalties are shootout goals and are not added to either score.",
        openFootball: "ft/et/p arrays use the same rule. A prose score string is ambiguous and is not converted into a result.",
        apiFootball: "Not used in this retrieval. fulltime would be regulation; extratime below fulltime is ambiguous; penalty is not added to goals.",
        winnerTeamId: "Not set. A qualification winner is not stored as the match winner.",
        aggregate: "No aggregate column. Two legs remain separate matches.",
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({
    ok: inventory.ok,
    remaining: inventory.remainingBudget,
    requests,
    available: datasets.filter((d) => d.available === true).map((d) => ({
      c: d.competition,
      season: d.providerSeason,
      n: d.rawMatchCount,
    })),
  }, null, 2));
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
