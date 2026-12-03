import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { executeHttp } from "../src/lib/api-management/request-executor";
import { reserveRequest } from "../src/lib/media/budget";
import { assertPhase65aApprovals } from "./phase65a/approvals";
import { loadLedger, saveLedger } from "./phase65a/ledger";

async function main() {
  assertPhase65aApprovals();
  let ledger = await loadLedger();
  const queries = [
    ["p3205-label", `SELECT ?label WHERE { wd:P3205 rdfs:label ?label . FILTER(LANG(?label)="en") } LIMIT 1`],
    ["p3205-value", `SELECT ?item WHERE { ?item wdt:P3205 "57" . } LIMIT 3`],
    ["fifa-classes", `SELECT ?team ?classLabel WHERE { ?team wdt:P3441 "BRA" . ?team wdt:P31 ?class . ?class rdfs:label ?classLabel . FILTER(LANG(?classLabel)="en") } LIMIT 30`],
  ] as const;
  const results: Array<Record<string, unknown>> = [];
  for (const [source, query] of queries) {
    ledger = { ...ledger, ...reserveRequest(ledger), entries: ledger.entries };
    const response = await executeHttp({
      providerCode: "wikidata",
      path: "sparql",
      query: { query, format: "json" },
      timeoutMs: 30_000,
    });
    const json = response.json as { results?: { bindings?: Array<Record<string, { value?: string }>> } };
    const bindings = json.results?.bindings ?? [];
    ledger.entries.push({ at: new Date().toISOString(), source, ok: true, note: `bindings:${bindings.length}` });
    await saveLedger(ledger);
    results.push({
      source,
      bindings: bindings.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value.value ?? null]))),
    });
  }
  await writeFile(join(process.cwd(), "docs", "ops", "phase65a-property-probe.json"), JSON.stringify({ results }, null, 2));
  console.log(JSON.stringify({ requests: ledger.requests, sources: results.map((row) => ({ source: row.source, bindings: (row.bindings as unknown[]).length })) }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
