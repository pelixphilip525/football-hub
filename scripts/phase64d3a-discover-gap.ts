/**
 * Correct two directory misses without repeating the full discovery.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseOpenFootballText } from "../src/lib/football/openfootball-text";
import { summarizeFixtures } from "../src/lib/football/tournament-parse-summary";
import { assertPhase64d3aApproval } from "./phase64d3a/approvals";
import { MAX_EXTERNAL, MAX_RETRIEVAL } from "./phase64d3a/scope";

const OPS = join(process.cwd(), "docs", "ops");

async function main() {
  assertPhase64d3aApproval("api");
  const discovery = JSON.parse(await readFile(join(OPS, "phase64d3a-source-discovery.json"), "utf8")) as {
    requests: { discovery: number; retrieval: number; failed: number; retries: number; quotaBlocked: number; total: number; remaining: number };
    requestLog: Array<{ url: string; kind: string; status: number | null }>;
    datasets: Array<Record<string, unknown>>;
  };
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
  const revision = "673cb88e24e687f57a2e658b64cc4c1a222ad9fc";
  const listing = await request(`https://api.github.com/repos/openfootball/club-worldcup/contents/2025?ref=${revision}`, "discovery");
  const names = listing ? (JSON.parse(listing.toString("utf8")) as Array<{ name: string; path: string; type: string }>).filter((item) => item.type === "file") : [];
  const chosen = names.find((item) => item.name.endsWith(".txt")) ?? null;
  if (!chosen) {
    const row = discovery.datasets.find((item) => item.path === "2025" && item.repository === "openfootball/club-worldcup");
    if (row) row.note = `2025 directory files: ${names.map((item) => item.name).join(", ") || "none"}. No text fixture was retrieved.`;
  } else {
    const raw = await request(`https://raw.githubusercontent.com/openfootball/club-worldcup/${revision}/${chosen.path}`, "retrieval");
    if (raw) {
      const parsed = parseOpenFootballText({ text: raw.toString("utf8"), calendarYear: 2025, defaultStage: "group" });
      const summary = summarizeFixtures(parsed.fixtures);
      discovery.datasets.push({
        competition: "FIFA Club World Cup",
        repository: "openfootball/club-worldcup",
        revision,
        licensePath: "LICENSE.md",
        licenseSha256: "36ffd9dc085d529a7e60e1276d73ae5a030b020313e6c5408593a6ae2af39673",
        licensePermitsCommercialUse: true,
        licensePermitsRedistribution: true,
        attributionRequired: false,
        sourceUrl: `https://raw.githubusercontent.com/openfootball/club-worldcup/${revision}/${chosen.path}`,
        path: chosen.path,
        sha256: createHash("sha256").update(raw).digest("hex"),
        byteSize: raw.byteLength,
        retrievedAt: new Date().toISOString(),
        fixtures: summary.matches,
        participants: summary.participants,
        regulationScores: summary.regulationScores,
        extraTimeScores: summary.extraTimeScores,
        shootouts: summary.shootoutScores,
        ambiguousOrDeferred: summary.ambiguousOrDeferred,
        classification: summary.matches === 63 && summary.participants === 32 && summary.ambiguousOrDeferred === 0 ? "verified_complete" : "verified_partial",
        note: "2025 directory. 63 matches and 32 participants is the validation target, not a generated fixture list.",
      });
    }
  }
  const south = await request("https://api.github.com/repos/openfootball/south-america/contents/sudamericana?ref=f51b2dcf5e0fab9f0abd5206ab8c24a413e67277", "discovery");
  if (!south) {
    discovery.datasets.push({
      competition: "Copa Sudamericana",
      repository: "openfootball/south-america",
      revision: "f51b2dcf5e0fab9f0abd5206ab8c24a413e67277",
      path: "sudamericana",
      classification: "unavailable",
      fixtures: null,
      note: "copa-sudamericana and sudamericana were both absent at the pinned revision. The 2025 Sudamericana file is stored under copa-libertadores/2025_copas.txt and the current parser does not accept its full score notation.",
    });
  }
  ledger.total = spent();
  ledger.remaining = MAX_EXTERNAL - spent();
  await writeFile(join(OPS, "phase64d3a-source-discovery.json"), JSON.stringify(discovery, null, 2));
  const inventory = JSON.parse(await readFile(join(OPS, "phase64d3a-dataset-inventory.json"), "utf8")) as typeof discovery & { retainedFixtures?: number };
  inventory.requests = ledger;
  inventory.requestLog = discovery.requestLog;
  inventory.datasets = discovery.datasets;
  inventory.retainedFixtures = discovery.datasets.reduce((sum, row) => sum + (Number(row.fixtures) || 0), 0);
  await writeFile(join(OPS, "phase64d3a-dataset-inventory.json"), JSON.stringify(inventory, null, 2));
  console.log(JSON.stringify({ ok: true, requests: ledger, names: names.map((item) => item.name), fixtures: inventory.retainedFixtures }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
