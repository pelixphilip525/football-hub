import { z } from "zod";
import type { ApiEngine, EngineRequest } from "@/lib/api-management";

const sparqlResult = z.object({
  head: z.unknown().optional(),
  results: z
    .object({
      bindings: z.array(z.record(z.string(), z.unknown())),
    })
    .optional(),
});

/** Bound SELECT queries only — never unbounded CONSTRUCT dumps. */
const MAX_LIMIT = 50;

function sparqlRequest(operation: string, query: string): EngineRequest {
  return {
    provider: "wikidata",
    operation,
    capability: "sparql_query",
    path: "/sparql",
    query: { format: "json", query },
    cacheTtlMs: 300_000,
  };
}

export function createWikidataClient(engine: ApiEngine) {
  async function run(operation: string, query: string) {
    if (!/\bLIMIT\s+\d+/i.test(query)) {
      query = `${query.trim()} LIMIT ${MAX_LIMIT}`;
    }
    const limitMatch = query.match(/\bLIMIT\s+(\d+)/i);
    if (limitMatch && Number(limitMatch[1]) > MAX_LIMIT) {
      query = query.replace(/\bLIMIT\s+\d+/i, `LIMIT ${MAX_LIMIT}`);
    }
    return engine.execute(sparqlRequest(operation, query), { schema: sparqlResult });
  }

  return {
    countries: () =>
      run(
        "wd_countries",
        `SELECT ?item ?itemLabel WHERE {
          ?item wdt:P31 wd:Q6256.
          SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
        }`,
      ),
    footballClubs: () =>
      run(
        "wd_clubs",
        `SELECT ?item ?itemLabel WHERE {
          ?item wdt:P31 wd:Q476028.
          SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
        }`,
      ),
    entityById: (qid: string) =>
      run(
        "wd_entity",
        `SELECT ?itemLabel WHERE {
          BIND(wd:${qid.replace(/[^Q0-9]/g, "")} AS ?item)
          SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
        }`,
      ),
  };
}
