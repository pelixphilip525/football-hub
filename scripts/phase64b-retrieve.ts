/**
 * Discover and retrieve OpenFootball secondary league datasets at a pinned revision.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { assertAllPhase64bApprovals } from "./phase64b/approvals";
import {
  APPROVED_COMPETITIONS,
  OPENFOOTBALL_LICENSE,
  OPENFOOTBALL_REVISION,
  PHASE64B_MAX_EXTERNAL_REQUESTS,
  PHASE64B_MAX_SEASON_DATASETS,
  PROPOSED_SEASONS,
} from "./phase64b/scope";
import { extractOpenFootballMatches } from "./phase64b/of-extract";

const CACHE = join(process.cwd(), ".tmp", "phase64b-of");
const RAW = "https://raw.githubusercontent.com/openfootball/football.json";
const TREE = `https://api.github.com/repos/openfootball/football.json/git/trees/${OPENFOOTBALL_REVISION}?recursive=1`;
const ACCOUNTING = join(process.cwd(), "docs", "ops", "phase64b-request-accounting.json");

type Acc = {
  discovery: number;
  retrieval: number;
  failed: number;
  retries: number;
  testRequests: number;
  quotaBlocked: number;
};

function loadAcc(): Acc {
  if (!existsSync(ACCOUNTING)) {
    return { discovery: 0, retrieval: 0, failed: 0, retries: 0, testRequests: 0, quotaBlocked: 0 };
  }
  return JSON.parse(readFileSync(ACCOUNTING, "utf8")) as Acc;
}

async function fetchText(url: string) {
  const res = await fetch(url, {
    headers: { "User-Agent": "FootballHub/6.4B (secondary historical retrieval)" },
  });
  return { ok: res.ok, status: res.status, text: await res.text() };
}

async function main() {
  assertAllPhase64bApprovals();
  const acc = loadAcc();
  await mkdir(CACHE, { recursive: true });
  const liveBudget = () =>
    acc.discovery + acc.retrieval + acc.failed + acc.retries + acc.testRequests;
  if (liveBudget() >= PHASE64B_MAX_EXTERNAL_REQUESTS) {
    throw new Error("request budget exhausted");
  }

  let treePaths = new Set<string>();
  const treeCache = join(CACHE, "tree.json");
  if (existsSync(treeCache)) {
    treePaths = new Set(JSON.parse(await readFile(treeCache, "utf8")) as string[]);
  } else {
    acc.discovery += 1;
    const tree = await fetchText(TREE);
    if (!tree.ok) {
      acc.failed += 1;
      throw new Error(`git tree HTTP ${tree.status}`);
    }
    const parsed = JSON.parse(tree.text) as { tree?: Array<{ path?: string; type?: string }> };
    treePaths = new Set(
      (parsed.tree ?? []).filter((t) => t.type === "blob" && t.path).map((t) => String(t.path)),
    );
    await writeFile(treeCache, JSON.stringify([...treePaths]));
  }

  const planned = PROPOSED_SEASONS.flatMap((season) =>
    APPROVED_COMPETITIONS.map((c) => ({ season, ...c })),
  ).slice(0, PHASE64B_MAX_SEASON_DATASETS);

  const datasets: Record<string, unknown>[] = [];
  for (const spec of planned) {
    const rel = `${spec.season}/${spec.ofFile}`;
    const url = `${RAW}/${OPENFOOTBALL_REVISION}/${rel}`;
    const cacheFile = join(CACHE, rel.replace("/", "_"));
    if (!treePaths.has(rel)) {
      datasets.push({
        competition: spec.name,
        ofFile: spec.ofFile,
        season: spec.season,
        sourceUrl: url,
        repositoryRevision: OPENFOOTBALL_REVISION,
        license: OPENFOOTBALL_LICENSE,
        available: false,
        gap: "path_absent_in_pinned_tree",
        httpStatus: null,
      });
      continue;
    }
    let body: string;
    let fromCache = false;
    if (existsSync(cacheFile)) {
      body = await readFile(cacheFile, "utf8");
      fromCache = true;
    } else {
      if (liveBudget() >= PHASE64B_MAX_EXTERNAL_REQUESTS) throw new Error("request budget exhausted");
      const got = await fetchText(url);
      acc.retrieval += 1;
      if (!got.ok) {
        acc.failed += 1;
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
        available: false,
        parseError: true,
        sha256,
      });
      continue;
    }
    const matches = extractOpenFootballMatches(payload);
    const teams = new Set(matches.flatMap((m) => [m.team1, m.team2]));
    const ext = new Set<string>();
    let dup = 0;
    const rounds = [...new Set(matches.map((m) => m.roundName).filter(Boolean))];
    for (const m of matches) {
      if (ext.has(m.externalId)) dup += 1;
      ext.add(m.externalId);
    }
    const withFt = matches.filter((m) => m.finished).length;
    datasets.push({
      provider: "openfootball",
      competition: spec.name,
      ofFile: spec.ofFile,
      season: spec.season,
      sourceUrl: url,
      repositoryRevision: OPENFOOTBALL_REVISION,
      license: OPENFOOTBALL_LICENSE,
      retrievedAt: new Date().toISOString(),
      fromCache,
      sha256,
      byteSize: Buffer.byteLength(body),
      available: true,
      rawMatchCount: matches.length,
      validNormalized: matches.filter((m) => m.date && m.team1 !== m.team2).length,
      uniqueTeams: teams.size,
      fixturesWithFt: withFt,
      fixturesWithoutFt: matches.length - withFt,
      sourceStatusCoverage: [...new Set(matches.map((m) => m.sourceStatus))],
      datePrecision: "date-only (OpenFootball date field; no verified local/UTC kickoff)",
      duplicateSourceRecords: dup,
      invalidRecords: matches.filter((m) => !m.date || m.team1 === m.team2).length,
      competitionStageCoverage: rounds,
      expectedNewMatches: matches.filter((m) => m.date && m.team1 !== m.team2).length,
      expectedUnchanged: 0,
      teamNames: [...teams].sort(),
    });
  }

  const inventory = {
    ok: datasets.filter((d) => d.available).length > 0,
    phase: "6.4b",
    license: OPENFOOTBALL_LICENSE,
    repositoryRevision: OPENFOOTBALL_REVISION,
    requests: acc,
    remainingBudget: PHASE64B_MAX_EXTERNAL_REQUESTS - liveBudget(),
    datasets,
  };
  await mkdir(join(process.cwd(), "docs/ops"), { recursive: true });
  await writeFile(join(process.cwd(), "docs/ops/phase64b-dataset-inventory.json"), JSON.stringify(inventory, null, 2));
  await writeFile(ACCOUNTING, JSON.stringify(acc, null, 2));
  console.log(
    JSON.stringify(
      {
        ok: inventory.ok,
        remaining: inventory.remainingBudget,
        available: datasets.filter((d) => d.available).length,
        gaps: datasets.filter((d) => !d.available).map((d) => `${d.competition} ${d.season}`),
        requests: acc,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
