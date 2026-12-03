/**
 * Bounded international-tournament source discovery.
 * Phase accounting is separate from the durable Football-Data.org quota ledger.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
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
import { MAX_DISCOVERY, MAX_RETRIEVAL, PHASE } from "./phase64d2a/scope";

const OPS = join(process.cwd(), "docs", "ops");
const CACHE = join(process.cwd(), ".tmp", "phase64d2a");
const HEADERS = { "User-Agent": "football-hub-phase64d2a", Accept: "application/vnd.github+json" };

type Budget = { discovery: number; retrieval: number; failed: number; quotaBlocked: number };
type Dataset = Record<string, unknown>;

function sha(body: Buffer | string) {
  return createHash("sha256").update(body).digest("hex");
}

async function main() {
  assertAllPhase64d2aApprovals();
  const budget: Budget = { discovery: 0, retrieval: 0, failed: 0, quotaBlocked: 0 };
  const datasets: Dataset[] = [];
  const failures: Array<{ url: string; status: number | null }> = [];
  await mkdir(CACHE, { recursive: true });

  const treePath = join(process.cwd(), ".tmp", "phase64b-of", "tree.json");
  if (existsSync(treePath)) {
    const tree = JSON.parse(await readFile(treePath, "utf8")) as string[];
    const hits = tree.filter((path) => /world|euro|nations|copa/i.test(path));
    datasets.push({
      provider: "openfootball",
      competition: "football.json retained tree",
      source: "local .tmp/phase64b-of/tree.json",
      requests: 0,
      license: "CC0 applies only to the pinned football.json revision, not to other OpenFootball repositories",
      matchingPaths: hits,
      available: hits.length > 0,
    });
  }

  async function github(url: string, kind: "discovery" | "retrieval") {
    if (kind === "discovery" && budget.discovery >= MAX_DISCOVERY) {
      budget.quotaBlocked += 1;
      return null;
    }
    if (kind === "retrieval" && budget.retrieval >= MAX_RETRIEVAL) {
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

  const org = await github("https://api.github.com/orgs/openfootball/repos?per_page=100&page=1", "discovery");
  const repos = org ? (await org.json() as Array<{ name: string; license: { spdx_id?: string } | null; html_url: string }>) : [];
  const interesting = repos.filter((repo) => /world|euro|nation|copa|america/i.test(repo.name));
  datasets.push({
    provider: "openfootball",
    competition: "organization repository index",
    sourceUrl: "https://api.github.com/orgs/openfootball/repos",
    retrievedAt: new Date().toISOString(),
    repositoryCount: repos.length,
    interesting: interesting.map((repo) => ({
      name: repo.name,
      license: repo.license?.spdx_id ?? "not_declared_on_repository_object",
      url: repo.html_url,
    })),
    note: "A missing SPDX id is not evidence that the repository is unrestricted.",
  });

  const targets = [
    { repo: "world-cup", competition: "FIFA World Cup", editions: ["2014", "2018", "2022", "2026"] },
    { repo: "euro", competition: "UEFA European Championship", editions: ["2016", "2020", "2024"] },
    { repo: "uefa-euro", competition: "UEFA European Championship", editions: ["2016", "2020", "2024"] },
    { repo: "copa-america", competition: "Copa América", editions: ["2016", "2019", "2021", "2024"] },
    { repo: "nations-league", competition: "UEFA Nations League", editions: [] as string[] },
  ].filter((target) => interesting.some((repo) => repo.name === target.repo));

  for (const target of targets) {
    const listing = await github(`https://api.github.com/repos/openfootball/${target.repo}/contents/`, "discovery");
    const entries = listing ? (await listing.json() as Array<{ name: string; type: string; download_url: string | null }>) : [];
    const files = entries.filter((entry) => target.editions.some((edition) => entry.name.includes(edition)));
    for (const file of files.slice(0, 4)) {
      if (!file.download_url) continue;
      const body = await github(file.download_url, "retrieval");
      if (!body) continue;
      const text = Buffer.from(await body.arrayBuffer());
      const name = `${target.repo}-${file.name}`.replace(/[^\w.-]+/g, "_");
      await writeFile(join(CACHE, name), text);
      datasets.push({
        provider: "openfootball",
        competition: target.competition,
        edition: file.name,
        sourceUrl: file.download_url,
        retrievedAt: new Date().toISOString(),
        sha256: sha(text),
        byteSize: text.byteLength,
        license: interesting.find((repo) => repo.name === target.repo)?.license?.spdx_id ?? "unverified",
        privateCache: `.tmp/phase64d2a/${name}`,
        coverage: summarizeText(text.toString("utf8")),
      });
    }
    if (!files.length) {
      datasets.push({
        provider: "openfootball",
        competition: target.competition,
        repository: target.repo,
        available: false,
        rootEntries: entries.map((entry) => entry.name).slice(0, 40),
        message: "Target editions were not files at the repository root. Nested folders were not guessed.",
      });
    }
  }

  const statsbombRepo = await github("https://api.github.com/repos/statsbomb/open-data", "discovery");
  const statsbombMeta = statsbombRepo ? await statsbombRepo.json() as { license?: { spdx_id?: string }; description?: string } : null;
  const competitions = await github("https://raw.githubusercontent.com/statsbomb/open-data/master/data/competitions.json", "retrieval");
  if (competitions) {
    const body = Buffer.from(await competitions.arrayBuffer());
    await writeFile(join(CACHE, "statsbomb-competitions.json"), body);
    const rows = JSON.parse(body.toString("utf8")) as Array<{ competition_name?: string; season_name?: string; match_available?: string }>;
    const wanted = rows.filter((row) => /world cup|euro|nations league|copa am[eé]rica/i.test(String(row.competition_name)));
    datasets.push({
      provider: "statsbomb",
      competition: "open-data competition index",
      sourceUrl: "https://raw.githubusercontent.com/statsbomb/open-data/master/data/competitions.json",
      retrievedAt: new Date().toISOString(),
      sha256: sha(body),
      byteSize: body.byteLength,
      license: statsbombMeta?.license?.spdx_id ?? "unverified_from_repository_metadata",
      description: statsbombMeta?.description ?? null,
      editions: wanted.map((row) => ({
        competition: row.competition_name,
        season: row.season_name,
        matchIndex: row.match_available ?? null,
      })),
      productionImport: false,
      note: "Index only. Event files were not downloaded. Production import requires the license text, not only the repository SPDX field.",
    });
  }

  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: process.env.DATABASE_URL!,
    directUrl: process.env.DATABASE_DIRECT_URL!,
  });
  try {
    if (budget.discovery < MAX_DISCOVERY) {
      const store = createSqlStore(primary.sql);
      await syncCredentialsFromEnv(store, process.env);
      const engine = createApiEngine({
        store,
        retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
      });
      const client = createFootballDataClient(engine);
      const result = await client.competitions();
      budget.discovery += 1;
      const payload = result && typeof result === "object" && "data" in result ? (result as { data?: unknown }).data : result;
      const list = Array.isArray(payload)
        ? payload
        : Array.isArray((payload as { competitions?: unknown[] } | null)?.competitions)
          ? (payload as { competitions: Array<{ name?: string; code?: string }> }).competitions
          : [];
      const names = list.map((row) => `${row.code ?? ""} ${row.name ?? ""}`.trim());
      datasets.push({
        provider: "football_data",
        competition: "free competition list",
        sourceUrl: "https://api.football-data.org/v4/competitions",
        retrievedAt: new Date().toISOString(),
        count: names.length,
        internationalHits: names.filter((name) => /world cup|euro|nations|copa/i.test(name)),
        note: "Match payloads were not requested. Absence from this list is the verified free-plan coverage, not a claim about paid plans.",
      });
    }
  } catch (error) {
    budget.failed += 1;
    failures.push({ url: "football-data:/competitions", status: null });
    datasets.push({
      provider: "football_data",
      available: false,
      message: error instanceof Error ? error.message.slice(0, 300) : "request failed",
    });
  } finally {
    await primary.end();
  }

  datasets.push({
    provider: "api_football",
    available: false,
    requests: 0,
    message: "No live API-Football call. Prior project evidence limits free fixture seasons and no retained international tournament file was found. League ids were not guessed.",
  });

  const evidence = {
    phase: PHASE,
    at: new Date().toISOString(),
    budget,
    remaining: { discovery: MAX_DISCOVERY - budget.discovery, retrieval: MAX_RETRIEVAL - budget.retrieval },
    failures,
    datasets,
    productionImport: false,
  };
  await mkdir(OPS, { recursive: true });
  await writeFile(join(OPS, "phase64d2a-dataset-inventory.json"), JSON.stringify(evidence, null, 2));
  await writeFile(join(OPS, "phase64d2a-source-coverage.json"), JSON.stringify({
    phase: PHASE,
    verified: datasets.filter((row) => row.sha256),
    unavailable: datasets.filter((row) => row.available === false || row.message),
    estimatesAreNotConfirmed: true,
  }, null, 2));
  console.log(JSON.stringify({ ok: true, budget, datasets: datasets.length, failures: failures.length }, null, 2));
}

function summarizeText(text: string) {
  const lines = text.split(/\r?\n/);
  const scoreLines = lines.filter((line) => /\d+\s*-\s*\d+/.test(line) && /[A-Za-z]/.test(line));
  return {
    lineCount: lines.length,
    linesWithScorePattern: scoreLines.length,
    extraTimeMentions: lines.filter((line) => /a\.e\.t|extra time/i.test(line)).length,
    shootoutMentions: lines.filter((line) => /\bpen\b|shootout/i.test(line)).length,
    parseStatus: scoreLines.length ? "score_pattern_counted" : "format_not_counted_as_fixtures",
  };
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
