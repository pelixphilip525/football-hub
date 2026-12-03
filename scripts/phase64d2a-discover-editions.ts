/**
 * Continue Phase 6.4D.2A discovery within the remaining request budget.
 * Does not repeat the organization index, StatsBomb competition index, or Football-Data.org list.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createApiEngine,
  createSqlStore,
  syncCredentialsFromEnv,
} from "../src/lib/api-management";
import { createFootballDataClient } from "../src/lib/providers/football-data/operations";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { assertAllPhase64d2aApprovals } from "./phase64d2a/approvals";
import { parseFootballDataScore } from "./phase64d1/semantics";
import { MAX_DISCOVERY, MAX_EXTERNAL, MAX_RETRIEVAL } from "./phase64d2a/scope";

const OPS = join(process.cwd(), "docs", "ops");
const CACHE = join(process.cwd(), ".tmp", "phase64d2a");
const INVENTORY = join(OPS, "phase64d2a-dataset-inventory.json");
const HEADERS = { "User-Agent": "football-hub-phase64d2a", Accept: "application/vnd.github+json" };

type Budget = { discovery: number; retrieval: number; failed: number; quotaBlocked: number };
type Dataset = Record<string, unknown>;

function sha(body: Buffer | string) {
  return createHash("sha256").update(body).digest("hex");
}

async function main() {
  assertAllPhase64d2aApprovals();
  const prior = JSON.parse(await readFile(INVENTORY, "utf8")) as { budget: Budget; datasets: Dataset[]; failures: Array<{ url: string; status: number | null }> };
  const budget = { ...prior.budget };
  const datasets = [...prior.datasets];
  const failures = [...(prior.failures ?? [])];
  await mkdir(CACHE, { recursive: true });

  async function get(url: string, kind: "discovery" | "retrieval") {
    const spent = budget.discovery + budget.retrieval;
    if (spent >= MAX_EXTERNAL || (kind === "discovery" && budget.discovery >= MAX_DISCOVERY) || (kind === "retrieval" && budget.retrieval >= MAX_RETRIEVAL)) {
      budget.quotaBlocked += 1;
      return null;
    }
    const response = await fetch(url, { headers: HEADERS });
    budget[kind] += 1;
    if (!response.ok) {
      budget.failed += 1;
      failures.push({ url, status: response.status });
      return null;
    }
    return response;
  }

  const trees: Record<string, string[]> = {};
  for (const repo of ["worldcup", "euro", "copa-america", "europe"]) {
    const response = await get(`https://api.github.com/repos/openfootball/${repo}/git/trees/master?recursive=1`, "discovery");
    if (!response) continue;
    const body = await response.json() as { tree?: Array<{ path: string }> };
    trees[repo] = (body.tree ?? []).map((entry) => entry.path);
    datasets.push({
      provider: "openfootball",
      competition: `${repo} tree`,
      license: "CC0-1.0",
      sourceUrl: `https://github.com/openfootball/${repo}`,
      pathCount: trees[repo].length,
      paths: trees[repo].filter((path) => /2014|2016|2018|2019|2020|2021|2022|2024|2026|nation/i.test(path)).slice(0, 80),
    });
  }

  const license = await get("https://raw.githubusercontent.com/statsbomb/open-data/master/LICENSE", "discovery");
  if (license) {
    const text = await license.text();
    datasets.push({
      provider: "statsbomb",
      competition: "license",
      sourceUrl: "https://raw.githubusercontent.com/statsbomb/open-data/master/LICENSE",
      sha256: sha(text),
      byteSize: Buffer.byteLength(text),
      excerpt: text.slice(0, 500),
      productionImport: /non-?commercial|not.*commercial/i.test(text) ? "not_permitted_without_a_separate_license_review" : "review_required",
    });
  }

  const picks = [
    ["worldcup", "FIFA World Cup", ["2014", "2018", "2022", "2026"]],
    ["euro", "UEFA European Championship", ["2016", "2020", "2024"]],
    ["copa-america", "Copa América", ["2016", "2019", "2021", "2024"]],
    ["europe", "UEFA Nations League", ["nations", "league"]],
  ] as const;
  for (const [repo, competition, tokens] of picks) {
    const paths = (trees[repo] ?? []).filter((path) => tokens.some((token) => path.toLowerCase().includes(token.toLowerCase())) && /\.(txt|json)$/i.test(path));
    for (const path of paths.slice(0, 4)) {
      const url = `https://raw.githubusercontent.com/openfootball/${repo}/master/${path}`;
      const response = await get(url, "retrieval");
      if (!response) continue;
      const body = Buffer.from(await response.arrayBuffer());
      const name = `${repo}-${path}`.replace(/[^\w.-]+/g, "_");
      await writeFile(join(CACHE, name), body);
      datasets.push({
        provider: "openfootball",
        competition,
        edition: path,
        sourceUrl: url,
        retrievedAt: new Date().toISOString(),
        sha256: sha(body),
        byteSize: body.byteLength,
        license: "CC0-1.0",
        attribution: `openfootball/${repo}`,
        privateCache: `.tmp/phase64d2a/${name}`,
        coverage: summarizeText(body.toString("utf8")),
        confirmed: true,
      });
    }
  }

  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: process.env.DATABASE_URL!,
    directUrl: process.env.DATABASE_DIRECT_URL!,
  });
  try {
    const store = createSqlStore(primary.sql);
    await syncCredentialsFromEnv(store, process.env);
    const engine = createApiEngine({
      store,
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    });
    const client = createFootballDataClient(engine);
    for (const spec of [
      { code: "WC", competition: "FIFA World Cup", seasons: [2022, 2018, 2014, 2026] },
      { code: "EC", competition: "UEFA European Championship", seasons: [2024, 2020, 2016] },
    ]) {
      let blocked = false;
      for (const season of spec.seasons) {
        if (budget.retrieval >= MAX_RETRIEVAL || budget.discovery + budget.retrieval >= MAX_EXTERNAL) {
          budget.quotaBlocked += 1;
          break;
        }
        if (blocked) break;
        try {
          const result = await client.competitionMatches(spec.code, { season });
          budget.retrieval += 1;
          if (!result.ok) {
            budget.failed += 1;
            if (result.statusCode === 403) blocked = true;
            datasets.push({
              provider: "football_data",
              competition: spec.competition,
              edition: String(season),
              available: false,
              httpStatus: result.statusCode ?? null,
              message: result.message.slice(0, 240),
            });
            continue;
          }
          const data = result.data as { matches?: Array<Record<string, unknown>> };
          const matches = data.matches ?? [];
          const parsed = matches.map((match) => parseFootballDataScore(match.score));
          const body = JSON.stringify({ count: matches.length });
          datasets.push({
            provider: "football_data",
            competition: spec.competition,
            edition: String(season),
            sourceUrl: `https://api.football-data.org/v4/competitions/${spec.code}/matches?season=${season}`,
            retrievedAt: new Date().toISOString(),
            license: "Football-Data.org terms; attribution required; raw payload retained only in the provider cache, not in docs",
            sha256: sha(body),
            confirmed: true,
            fixtures: matches.length,
            verifiedResults: parsed.filter((row) => row.homeFt != null && row.awayFt != null).length,
            extraTime: parsed.filter((row) => row.homeEt != null).length,
            shootouts: parsed.filter((row) => row.homePen != null).length,
            ambiguous: parsed.filter((row) => row.ambiguous).length,
            teams: new Set(matches.flatMap((match) => {
              const home = match.homeTeam as { name?: string } | undefined;
              const away = match.awayTeam as { name?: string } | undefined;
              return [home?.name, away?.name].filter(Boolean);
            })).size,
            note: "Checksum covers the count summary, not a redistributed raw payload.",
          });
        } catch (error) {
          budget.failed += 1;
          const message = error instanceof Error ? error.message : "failed";
          if (/403/.test(message)) blocked = true;
          datasets.push({ provider: "football_data", competition: spec.competition, edition: String(season), available: false, message: message.slice(0, 240) });
        }
      }
    }
  } finally {
    await primary.end();
  }

  const evidence = {
    phase: "6.4d.2a",
    at: new Date().toISOString(),
    budget,
    remaining: { discovery: MAX_DISCOVERY - budget.discovery, retrieval: MAX_RETRIEVAL - budget.retrieval, external: MAX_EXTERNAL - budget.discovery - budget.retrieval },
    failures,
    datasets,
    productionImport: false,
  };
  await writeFile(INVENTORY, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ ok: true, budget, datasets: datasets.length }, null, 2));
}

function summarizeText(text: string) {
  const lines = text.split(/\r?\n/);
  const scoreLines = lines.filter((line) => /\d+\s*-\s*\d+/.test(line) && /[A-Za-z]/.test(line));
  const teams = new Set<string>();
  for (const line of scoreLines) {
    const match = line.match(/([A-Za-z][A-Za-z .'-]+?)\s+\d+\s*-\s*\d+/);
    if (match?.[1]) teams.add(match[1].trim());
  }
  return {
    lineCount: lines.length,
    linesWithScorePattern: scoreLines.length,
    namedSidesInScoreLines: teams.size,
    extraTimeMentions: lines.filter((line) => /a\.e\.t|extra time/i.test(line)).length,
    shootoutMentions: lines.filter((line) => /\bpen\b|shoot-?out/i.test(line)).length,
    parseStatus: scoreLines.length ? "score_pattern_counted_not_a_normalized_import" : "format_not_counted_as_fixtures",
  };
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
