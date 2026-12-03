import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertAllPhase64d2aApprovals } from "./phase64d2a/approvals";
import { MAX_DISCOVERY, MAX_EXTERNAL, MAX_RETRIEVAL } from "./phase64d2a/scope";

const OPS = join(process.cwd(), "docs", "ops");
const INVENTORY = join(OPS, "phase64d2a-dataset-inventory.json");
const HEADERS = { "User-Agent": "football-hub-phase64d2a", Accept: "application/vnd.github+json" };

async function main() {
  assertAllPhase64d2aApprovals();
  const prior = JSON.parse(await readFile(INVENTORY, "utf8")) as {
    budget: { discovery: number; retrieval: number; failed: number; quotaBlocked: number };
    remaining: { discovery: number; retrieval: number; external: number };
    datasets: Record<string, unknown>[];
    failures: Array<{ url: string; status: number | null }>;
    at: string;
  };
  const budget = { ...prior.budget };
  if (budget.discovery + 1 > MAX_DISCOVERY || budget.retrieval + 1 > MAX_RETRIEVAL || budget.discovery + budget.retrieval + 2 > MAX_EXTERNAL) {
    throw new Error("remaining budget cannot cover the final two requests");
  }
  const treeResponse = await fetch("https://api.github.com/repos/openfootball/internationals/git/trees/master?recursive=1", { headers: HEADERS });
  budget.discovery += 1;
  if (!treeResponse.ok) {
    budget.failed += 1;
    prior.failures.push({ url: "openfootball/internationals tree", status: treeResponse.status });
  }
  const tree = treeResponse.ok ? await treeResponse.json() as { tree?: Array<{ path: string }> } : { tree: [] };
  const nationPaths = (tree.tree ?? []).map((entry) => entry.path).filter((path) => /nation/i.test(path));
  prior.datasets.push({
    provider: "openfootball",
    competition: "internationals tree",
    license: "CC0-1.0",
    sourceUrl: "https://github.com/openfootball/internationals",
    nationsLeaguePaths: nationPaths.slice(0, 40),
    nationsLeaguePathCount: nationPaths.length,
  });
  const cupUrl = "https://raw.githubusercontent.com/openfootball/worldcup/master/2022--qatar/cup.txt";
  const cup = await fetch(cupUrl, { headers: HEADERS });
  budget.retrieval += 1;
  if (!cup.ok) {
    budget.failed += 1;
    prior.failures.push({ url: cupUrl, status: cup.status });
  } else {
    const body = Buffer.from(await cup.arrayBuffer());
    await mkdir(join(process.cwd(), ".tmp", "phase64d2a"), { recursive: true });
    await writeFile(join(process.cwd(), ".tmp", "phase64d2a", "worldcup-2022--qatar_cup.txt"), body);
    const lines = body.toString("utf8").split(/\r?\n/);
    prior.datasets.push({
      provider: "openfootball",
      competition: "FIFA World Cup",
      edition: "2022--qatar/cup.txt",
      sourceUrl: cupUrl,
      retrievedAt: new Date().toISOString(),
      sha256: createHash("sha256").update(body).digest("hex"),
      byteSize: body.byteLength,
      license: "CC0-1.0",
      attribution: "openfootball/worldcup",
      confirmed: true,
      coverage: {
        linesWithScorePattern: lines.filter((line) => /\d+\s*-\s*\d+/.test(line) && /[A-Za-z]/.test(line)).length,
        extraTimeMentions: lines.filter((line) => /a\.e\.t|extra time/i.test(line)).length,
        shootoutMentions: lines.filter((line) => /\bpen\b|shoot-?out/i.test(line)).length,
        parseStatus: "score_pattern_counted_not_a_normalized_import",
      },
    });
  }
  prior.budget = budget;
  prior.remaining = {
    discovery: MAX_DISCOVERY - budget.discovery,
    retrieval: MAX_RETRIEVAL - budget.retrieval,
    external: MAX_EXTERNAL - budget.discovery - budget.retrieval,
  };
  prior.at = new Date().toISOString();
  await writeFile(INVENTORY, JSON.stringify(prior, null, 2));
  console.log(JSON.stringify({ ok: true, budget, nationsLeaguePathCount: nationPaths.length }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
