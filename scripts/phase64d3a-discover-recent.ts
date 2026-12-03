/**
 * One bounded follow-up for 2021-2025 files missed by alphabetical selection.
 * Counts against the same Phase 6.4D.3A request ledger.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseOpenFootballText } from "../src/lib/football/openfootball-text";
import { summarizeFixtures } from "../src/lib/football/tournament-parse-summary";
import { assertPhase64d3aApproval } from "./phase64d3a/approvals";
import { MAX_EXTERNAL, MAX_RETRIEVAL } from "./phase64d3a/scope";

const OPS = join(process.cwd(), "docs", "ops");
const CACHE = join(process.cwd(), ".tmp", "phase64d3a");

type DiscoveryFile = {
  requests: { discovery: number; retrieval: number; failed: number; retries: number; quotaBlocked: number; total: number; remaining: number };
  requestLog: Array<{ url: string; kind: string; status: number | null }>;
  datasets: Array<Record<string, unknown>>;
  retainedFixtures?: number;
};

async function main() {
  assertPhase64d3aApproval("api");
  const discovery = JSON.parse(await readFile(join(OPS, "phase64d3a-source-discovery.json"), "utf8")) as DiscoveryFile;
  const ledger = discovery.requests;
  const spent = () => ledger.discovery + ledger.retrieval + ledger.failed + ledger.retries + ledger.quotaBlocked;
  async function request(url: string, kind: "discovery" | "retrieval") {
    if (spent() >= MAX_EXTERNAL || (kind === "retrieval" && ledger.retrieval >= MAX_RETRIEVAL)) return null;
    const response = await fetch(url, { headers: { accept: "application/vnd.github+json", "user-agent": "football-hub-phase64d3a" } });
    discovery.requestLog.push({ url, kind, status: response.status });
    if (!response.ok) {
      ledger.failed += 1;
      return null;
    }
    ledger[kind] += 1;
    return Buffer.from(await response.arrayBuffer());
  }
  const listings = [
    { competition: "FIFA Club World Cup", repo: "club-worldcup", revision: "673cb88e24e687f57a2e658b64cc4c1a222ad9fc", dir: "2025" },
    { competition: "Copa Libertadores", repo: "south-america", revision: "f51b2dcf5e0fab9f0abd5206ab8c24a413e67277", dir: "copa-libertadores" },
    { competition: "Copa Sudamericana", repo: "south-america", revision: "f51b2dcf5e0fab9f0abd5206ab8c24a413e67277", dir: "copa-sudamericana" },
  ];
  await mkdir(CACHE, { recursive: true });
  for (const listing of listings) {
    const body = await request(`https://api.github.com/repos/openfootball/${listing.repo}/contents/${listing.dir}?ref=${listing.revision}`, "discovery");
    if (!body) {
      discovery.datasets.push({
        competition: listing.competition,
        repository: `openfootball/${listing.repo}`,
        revision: listing.revision,
        path: listing.dir,
        classification: "unavailable",
        fixtures: null,
        note: "The 2021-2025 directory listing was not present at the pinned revision.",
      });
      continue;
    }
    const entries = JSON.parse(body.toString("utf8")) as Array<{ name: string; type: string; path: string }>;
    const files = entries
      .filter((entry) => entry.type === "file" && /202[1-5]/.test(entry.name))
      .sort((left, right) => right.name.localeCompare(left.name))
      .slice(0, listing.competition === "FIFA Club World Cup" ? 1 : 2);
    if (files.length === 0) {
      discovery.datasets.push({
        competition: listing.competition,
        repository: `openfootball/${listing.repo}`,
        revision: listing.revision,
        path: listing.dir,
        classification: "unavailable",
        fixtures: null,
        note: "The directory exists, but it has no 2021-2025 fixture file at this revision.",
      });
    }
    for (const file of files) {
      const raw = await request(`https://raw.githubusercontent.com/openfootball/${listing.repo}/${listing.revision}/${file.path}`, "retrieval");
      if (!raw) continue;
      await writeFile(join(CACHE, `${listing.repo}--${file.path.replace(/[^\w.]+/g, "_")}`), raw);
      const year = Number(file.name.match(/20\d{2}/)?.[0] ?? 2025);
      const parsed = parseOpenFootballText({ text: raw.toString("utf8"), calendarYear: year, defaultStage: "group" });
      const summary = summarizeFixtures(parsed.fixtures);
      discovery.datasets.push({
        competition: listing.competition,
        repository: `openfootball/${listing.repo}`,
        revision: listing.revision,
        licensePath: "LICENSE.md",
        licenseSha256: "36ffd9dc085d529a7e60e1276d73ae5a030b020313e6c5408593a6ae2af39673",
        licensePermitsCommercialUse: true,
        licensePermitsRedistribution: true,
        attributionRequired: false,
        sourceUrl: `https://raw.githubusercontent.com/openfootball/${listing.repo}/${listing.revision}/${file.path}`,
        path: file.path,
        sha256: createHash("sha256").update(raw).digest("hex"),
        byteSize: raw.byteLength,
        retrievedAt: new Date().toISOString(),
        fixtures: summary.matches,
        participants: summary.participants,
        regulationScores: summary.regulationScores,
        extraTimeScores: summary.extraTimeScores,
        shootouts: summary.shootoutScores,
        ambiguousOrDeferred: summary.ambiguousOrDeferred,
        classification: parsed.errors.length > 0 || summary.duplicateKeys.length > 0 ? "blocked" : "verified_partial",
        note: "Retrieved in the 2021-2025 follow-up. Club names are not production identities. This file alone is not a complete multi-year collection.",
      });
    }
  }
  ledger.total = spent();
  ledger.remaining = MAX_EXTERNAL - spent();
  await writeFile(join(OPS, "phase64d3a-source-discovery.json"), JSON.stringify(discovery, null, 2));
  const inventory = JSON.parse(await readFile(join(OPS, "phase64d3a-dataset-inventory.json"), "utf8")) as DiscoveryFile;
  inventory.requests = ledger;
  inventory.requestLog = discovery.requestLog;
  inventory.datasets = discovery.datasets;
  inventory.retainedFixtures = discovery.datasets.reduce((sum, row) => sum + (Number(row.fixtures) || 0), 0);
  await writeFile(join(OPS, "phase64d3a-dataset-inventory.json"), JSON.stringify(inventory, null, 2));
  console.log(JSON.stringify({ ok: true, requests: ledger, fixtures: inventory.retainedFixtures }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
