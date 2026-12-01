/**
 * Residual Phase 4.1 live checks within remaining budgets after first pass.
 * AF: fixtures last=1; Commons: alternate title; OF/SB: re-fetch after JSON content-type fix.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import {
  createApiEngine,
  createMemoryStore,
  syncCredentialsFromEnv,
  type EngineResult,
} from "../src/lib/api-management";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";
import { createWikimediaClient } from "../src/lib/providers/wikimedia/operations";
import { createOpenFootballClient } from "../src/lib/providers/openfootball/operations";
import { createStatsBombClient } from "../src/lib/providers/statsbomb/operations";
import { createWikidataClient } from "../src/lib/providers/wikidata/operations";

const used = {
  api_football: 0,
  wikidata: 0,
  wikimedia_commons: 0,
  openfootball: 0,
  statsbomb: 0,
};
const budget = {
  api_football: 2,
  wikidata: 1,
  wikimedia_commons: 1,
  openfootball: 1,
  statsbomb: 1,
};

type K = keyof typeof budget;
const rows: Array<Record<string, unknown>> = [];
const NO_RETRY = { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 };

function transport(p: K): typeof fetch {
  return async (input, init) => {
    if (used[p] >= budget[p]) throw new Error(`budget ${p}`);
    used[p] += 1;
    return fetch(input, init);
  };
}

function rec(provider: string, operation: string, result: EngineResult<unknown>, extra?: object) {
  rows.push({
    provider,
    operation,
    ok: result.ok,
    message: result.ok ? undefined : result.message,
    observed: result.ok
      ? { latencyMs: result.latencyMs, cacheHit: result.source.cacheHit, ...extra }
      : extra,
  });
}

async function main() {
  const store = createMemoryStore();
  await syncCredentialsFromEnv(store);

  {
    const engine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: transport("api_football"),
    });
    const client = createApiFootballClient(engine);
    const fixtures = await client.fixtures({ league: 39, season: 2024, last: 1 });
    rec("api_football", "fixtures?league=39&season=2024&last=1", fixtures, {
      results:
        fixtures.ok && typeof (fixtures.data as { results?: number }).results === "number"
          ? (fixtures.data as { results: number }).results
          : null,
    });
  }

  {
    const engine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: transport("wikidata"),
    });
    const client = createWikidataClient(engine);
    const entity = await client.entityById("Q18656");
    const bindings =
      entity.ok &&
      (entity.data as { results?: { bindings?: unknown[] } }).results?.bindings;
    rec("wikidata", "SPARQL Q18656 recheck", entity, {
      bindingCount: Array.isArray(bindings) ? bindings.length : null,
      sampleLabel:
        Array.isArray(bindings) && bindings[0]
          ? ((bindings[0] as { itemLabel?: { value?: string } }).itemLabel?.value ?? null)
          : null,
    });
  }

  {
    const engine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: transport("wikimedia_commons"),
    });
    const client = createWikimediaClient(engine);
    const meta = await client.imageInfo("File:Flag_of_FIFA.svg");
    let info: Record<string, unknown> | null = null;
    if (meta.ok) {
      const pages = (meta.data as { query?: { pages?: Record<string, unknown> } }).query
        ?.pages;
      const page = pages ? Object.values(pages)[0] : null;
      const ii = (page as { imageinfo?: Array<Record<string, unknown>>; missing?: string } | null);
      if (ii && !("missing" in ii && ii.missing !== undefined)) {
        const row = ii.imageinfo?.[0];
        const ext = row?.extmetadata as Record<string, { value?: string }> | undefined;
        info = {
          mime: row?.mime ?? null,
          width: row?.width ?? null,
          height: row?.height ?? null,
          size: row?.size ?? null,
          urlPresent: typeof row?.url === "string",
          licenseShortName: ext?.LicenseShortName?.value ?? null,
          artistPresent: Boolean(ext?.Artist?.value),
        };
      } else {
        info = { missing: true };
      }
    }
    rec("wikimedia_commons", "imageinfo File:Flag_of_FIFA.svg", meta, info ?? undefined);
  }

  {
    const engine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: transport("openfootball"),
    });
    const client = createOpenFootballClient(engine);
    const dataset = await client.competitionSeason(
      "/openfootball/football.json/master/2024-25/en.1.json",
    );
    const data = dataset.ok ? dataset.data : null;
    rec("openfootball", "2024-25/en.1.json", dataset, {
      isArray: Array.isArray(data),
      name: data && typeof data === "object" && !Array.isArray(data) ? (data as { name?: string }).name ?? null : null,
      matchCount:
        data && typeof data === "object" && !Array.isArray(data) && Array.isArray((data as { matches?: unknown[] }).matches)
          ? (data as { matches: unknown[] }).matches.length
          : null,
      topKeys:
        data && typeof data === "object" && !Array.isArray(data)
          ? Object.keys(data as object).slice(0, 8)
          : Array.isArray(data)
            ? ["<array>"]
            : null,
    });
  }

  {
    const engine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: transport("statsbomb"),
    });
    const client = createStatsBombClient(engine);
    const comps = await client.competitions();
    rec("statsbomb", "competitions.json", comps, {
      rows: comps.ok && Array.isArray(comps.data) ? comps.data.length : null,
      sampleKeys:
        comps.ok &&
        Array.isArray(comps.data) &&
        comps.data[0] &&
        typeof comps.data[0] === "object"
          ? Object.keys(comps.data[0] as object).slice(0, 8)
          : null,
    });
  }

  console.log(JSON.stringify({ ok: rows.every((r) => r.ok), used, budget, rows }, null, 2));
  process.exit(rows.every((r) => r.ok) ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
