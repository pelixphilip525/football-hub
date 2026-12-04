import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
import { executeHttp } from "../src/lib/api-management/request-executor";
import { assertPhase65a1Approvals } from "./phase65a1/approvals";
import { countedRequest, loadContinuedLedger } from "./phase65a1/ledger";

async function main() {
  assertPhase65a1Approvals();
  const ledger = await loadContinuedLedger();
  const query = `
    SELECT ?item ?website WHERE {
      ?item wdt:P856 ?website .
      FILTER(STRSTARTS(STR(?website), "http://www.arsenal.com") || STRSTARTS(STR(?website), "https://www.arsenal.com") || STRSTARTS(STR(?website), "http://arsenal.com") || STRSTARTS(STR(?website), "https://arsenal.com"))
    } LIMIT 10
  `;
  const call = await countedRequest(ledger, "wikidata-website-diagnostic", async () => {
    const response = await executeHttp({
      providerCode: "wikidata",
      path: "sparql",
      query: { query, format: "json" },
      timeoutMs: 45_000,
      maxBytes: 2_000_000,
    });
    return response.json as { results?: { bindings?: unknown[] } };
  });
  const bindings = (call.value?.results?.bindings ?? []) as Array<{ item?: { value?: string }; website?: { value?: string } }>;
  console.log(JSON.stringify({
    requests: call.ledger.requests,
    bindings: bindings.length,
    rows: bindings.map((row) => ({ item: row.item?.value?.split("/").pop() ?? null, website: row.website?.value ?? null })),
  }));
}

main();
