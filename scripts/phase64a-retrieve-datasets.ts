/**
 * Retrieve OpenFootball season JSON (max 25). Counts toward remaining 33-request budget.
 * Prior discovery (7) is not repeated.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  APPROVED_COMPETITIONS,
  OPENFOOTBALL_LICENSE,
  PHASE64A_MAX_EXTERNAL_REQUESTS,
  PHASE64A_MAX_SEASON_DATASETS,
  PROPOSED_SEASONS,
} from "./phase64a/scope";
import { normalizeClubName } from "./phase62/import-helpers";

const PRIOR_DISCOVERY = 7;
const CACHE = join(process.cwd(), ".tmp", "phase64a-of");
const RAW = "https://raw.githubusercontent.com/openfootball/football.json";
const COMMIT_API =
  "https://api.github.com/repos/openfootball/football.json/commits/master";

type MatchRow = {
  date: string | null;
  team1: string;
  team2: string;
  homeFt: number | null;
  awayFt: number | null;
  finished: boolean;
  externalId: string;
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function parseFt(raw: unknown): { home: number | null; away: number | null } {
  const rec = asRecord(raw);
  if (rec?.ft && Array.isArray(rec.ft) && rec.ft.length >= 2) {
    const h = Number(rec.ft[0]);
    const a = Number(rec.ft[1]);
    return {
      home: Number.isFinite(h) ? h : null,
      away: Number.isFinite(a) ? a : null,
    };
  }
  const h = Number(rec?.ft1 ?? rec?.score1);
  const a = Number(rec?.ft2 ?? rec?.score2);
  return {
    home: Number.isFinite(h) ? h : null,
    away: Number.isFinite(a) ? a : null,
  };
}

export function extractOpenFootballMatches(payload: unknown): MatchRow[] {
  const root = asRecord(payload);
  const bags: unknown[] = [];
  if (Array.isArray(root?.matches)) bags.push(...root.matches);
  if (Array.isArray(root?.rounds)) {
    for (const round of root.rounds) {
      const r = asRecord(round);
      if (Array.isArray(r?.matches)) bags.push(...r.matches);
    }
  }
  if (!bags.length && Array.isArray(payload)) bags.push(...payload);
  const out: MatchRow[] = [];
  for (const item of bags) {
    const m = asRecord(item);
    if (!m) continue;
    const team1 = String(m.team1 ?? m.home ?? "").trim();
    const team2 = String(m.team2 ?? m.away ?? "").trim();
    const date = m.date != null ? String(m.date).slice(0, 10) : null;
    if (!team1 || !team2) continue;
    const ft = parseFt(m.score ?? m);
    const finished = ft.home != null && ft.away != null;
    const externalId =
      (typeof m.id === "string" && m.id) ||
      `${date ?? "unknown"}:${normalizeClubName(team1)}:${normalizeClubName(team2)}`;
    out.push({
      date,
      team1,
      team2,
      homeFt: ft.home,
      awayFt: ft.away,
      finished,
      externalId,
    });
  }
  return out;
}

async function fetchText(url: string, headers?: Record<string, string>) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "FootballHub/6.4A (historical dataset retrieval)",
      ...headers,
    },
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

async function main() {
  const started = Date.now();
  await mkdir(CACHE, { recursive: true });
  let live = 0;
  let failed = 0;
  const commitPath = join(CACHE, "commit.json");
  let commitSha: string | null = null;
  if (existsSync(commitPath)) {
    const prev = JSON.parse(await readFile(commitPath, "utf8")) as { sha?: string };
    commitSha = prev.sha ?? null;
  } else {
    const commit = await fetchText(COMMIT_API, {
      Accept: "application/vnd.github+json",
    });
    live += 1;
    if (!commit.ok) {
      failed += 1;
      throw new Error(`commit lookup failed status=${commit.status}`);
    }
    const parsed = JSON.parse(commit.text) as { sha?: string };
    commitSha = parsed.sha ?? null;
    await writeFile(commitPath, JSON.stringify({ sha: commitSha, at: new Date().toISOString() }));
  }
  if (!commitSha) throw new Error("missing commit sha");

  const datasets: Record<string, unknown>[] = [];
  const planned = PROPOSED_SEASONS.flatMap((season) =>
    APPROVED_COMPETITIONS.map((c) => ({ season, ...c })),
  ).slice(0, PHASE64A_MAX_SEASON_DATASETS);

  for (const spec of planned) {
    const rel = `${spec.season}/${spec.ofFile}`;
    const url = `${RAW}/${commitSha}/${rel}`;
    const cacheFile = join(CACHE, rel.replace("/", "_"));
    let body: string;
    let fromCache = false;
    if (existsSync(cacheFile)) {
      body = await readFile(cacheFile, "utf8");
      fromCache = true;
    } else {
      if (PRIOR_DISCOVERY + live >= PHASE64A_MAX_EXTERNAL_REQUESTS) {
        throw new Error("request budget exhausted before retrieval complete");
      }
      const got = await fetchText(url);
      live += 1;
      if (!got.ok) {
        failed += 1;
        datasets.push({
          competition: spec.name,
          season: spec.season,
          sourceUrl: url,
          available: false,
          httpStatus: got.status,
        });
        continue;
      }
      body = got.text;
      await mkdir(join(CACHE), { recursive: true });
      await writeFile(cacheFile, body);
    }
    const sha256 = createHash("sha256").update(body).digest("hex");
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      datasets.push({
        competition: spec.name,
        season: spec.season,
        sourceUrl: url,
        available: false,
        parseError: true,
        sha256,
      });
      continue;
    }
    const matches = extractOpenFootballMatches(payload);
    const teams = new Set<string>();
    const ext = new Set<string>();
    let dup = 0;
    let invalid = 0;
    let dated = 0;
    for (const m of matches) {
      if (!m.date || m.team1 === m.team2) {
        invalid += 1;
        continue;
      }
      dated += 1;
      teams.add(m.team1);
      teams.add(m.team2);
      if (ext.has(m.externalId)) dup += 1;
      ext.add(m.externalId);
    }
    const alreadyImported = spec.name === "Premier League" && spec.season === "2024-25";
    datasets.push({
      competition: spec.name,
      ofFile: spec.ofFile,
      season: spec.season,
      sourceUrl: url,
      repositoryRevision: commitSha,
      license: OPENFOOTBALL_LICENSE,
      retrievedAt: new Date().toISOString(),
      fromCache,
      sha256,
      byteSize: Buffer.byteLength(body),
      rawMatchCount: matches.length,
      validNormalized: dated,
      uniqueTeams: teams.size,
      finishedCount: matches.filter((m) => m.finished).length,
      fullTimeScoreCoverage: matches.filter((m) => m.finished).length,
      datePrecision: "date-only (OpenFootball date field; no verified local/UTC kickoff)",
      duplicateSourceRecords: dup,
      invalidRecords: invalid,
      expectedUnchanged: alreadyImported ? 380 : 0,
      expectedNewMatches: alreadyImported ? Math.max(0, dated - 380) : dated,
      alreadyImported,
      teamNames: [...teams].sort(),
    });
  }

  const inventory = {
    ok: datasets.every((d) => d.available !== false && d.parseError !== true),
    phase: "6.4a-r2",
    license: OPENFOOTBALL_LICENSE,
    repositoryRevision: commitSha,
    priorDiscoveryRequests: PRIOR_DISCOVERY,
    liveRetrievalRequests: live,
    cachedPayloadReuse: datasets.filter((d) => d.fromCache).length,
    failedRequests: failed,
    remainingBudget: PHASE64A_MAX_EXTERNAL_REQUESTS - PRIOR_DISCOVERY - live,
    datasets,
    durationMs: Date.now() - started,
  };
  await mkdir(join(process.cwd(), "docs/ops"), { recursive: true });
  await writeFile(
    join(process.cwd(), "docs/ops/phase64a-dataset-inventory.json"),
    JSON.stringify(inventory, null, 2),
  );
  console.log(
    JSON.stringify(
      {
        ok: inventory.ok,
        live,
        failed,
        remaining: inventory.remainingBudget,
        datasets: datasets.length,
        seasons: datasets.map((d) => ({
          c: d.competition,
          s: d.season,
          n: d.validNormalized,
          teams: d.uniqueTeams,
          sha: typeof d.sha256 === "string" ? String(d.sha256).slice(0, 12) : null,
        })),
      },
      null,
      2,
    ),
  );
  if (!inventory.ok) process.exit(2);
}

const invokedDirectly = process.argv[1]?.includes("phase64a-retrieve-datasets");
if (invokedDirectly) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
