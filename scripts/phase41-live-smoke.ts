/**
 * Phase 4.1 limited live provider smoke tests.
 * Hard budgets: AF 5, FD 5, Wikidata 2, Commons 2, OpenFootball 2, StatsBomb 2.
 * Retries disabled. Secrets never printed. Memory store only (no primary DB writes).
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import {
  createApiEngine,
  createMemoryStore,
  discoverCredentialEnvSlots,
  syncCredentialsFromEnv,
  type EngineResult,
} from "../src/lib/api-management";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";
import { createFootballDataClient } from "../src/lib/providers/football-data/operations";
import { createWikidataClient } from "../src/lib/providers/wikidata/operations";
import { createWikimediaClient } from "../src/lib/providers/wikimedia/operations";
import { createOpenFootballClient } from "../src/lib/providers/openfootball/operations";
import { createStatsBombClient } from "../src/lib/providers/statsbomb/operations";

const BUDGET = {
  api_football: 5,
  football_data: 5,
  wikidata: 2,
  wikimedia_commons: 2,
  openfootball: 2,
  statsbomb: 2,
} as const;

type ProviderKey = keyof typeof BUDGET;

const used: Record<ProviderKey, number> = {
  api_football: 0,
  football_data: 0,
  wikidata: 0,
  wikimedia_commons: 0,
  openfootball: 0,
  statsbomb: 0,
};

type SmokeRow = {
  provider: string;
  operation: string;
  ok: boolean;
  statusCode?: number;
  message?: string;
  observed?: Record<string, unknown>;
  liveRequest: boolean;
};

const results: SmokeRow[] = [];
const NO_RETRY = {
  maxRetries: 0,
  baseDelayMs: 0,
  maxDelayMs: 0,
  jitterRatio: 0,
} as const;

function countTransport(provider: ProviderKey): typeof fetch {
  return async (input, init) => {
    if (used[provider] >= BUDGET[provider]) {
      throw new Error(`Smoke budget exhausted for ${provider}`);
    }
    used[provider] += 1;
    return fetch(input, init);
  };
}

function record(
  provider: string,
  operation: string,
  result: EngineResult<unknown>,
  extra?: Record<string, unknown>,
) {
  if (result.ok) {
    results.push({
      provider,
      operation,
      ok: true,
      liveRequest: true,
      observed: {
        sourceProvider: result.source.provider,
        credentialEnvVar: result.source.credentialEnvVar ?? null,
        cacheHit: result.source.cacheHit,
        latencyMs: result.latencyMs,
        ...extra,
      },
    });
  } else {
    results.push({
      provider,
      operation,
      ok: false,
      liveRequest: true,
      statusCode: result.statusCode,
      message: result.message,
      observed: extra,
    });
  }
}

async function main() {
  const discovery = discoverCredentialEnvSlots();
  const store = createMemoryStore();
  await syncCredentialsFromEnv(store);

  const afSlots =
    discovery.providers.find((p) => p.providerCode === "api_football")?.slots ??
    [];
  const fdSlots =
    discovery.providers.find((p) => p.providerCode === "football_data")?.slots ??
    [];

  const credentialCoverage = {
    api_football: {
      configured: afSlots.map((s) => s.envVar),
      smokeTested: [] as string[],
      unverified: afSlots.map((s) => s.envVar),
      note: "Only the selected eligible key is live-tested; others remain unverified (not assumed healthy).",
    },
    football_data: {
      configured: fdSlots.map((s) => s.envVar),
      smokeTested: [] as string[],
      unverified: fdSlots.map((s) => s.envVar),
      note: "Only the selected eligible key is live-tested; others remain unverified (not assumed healthy).",
    },
  };

  // API-Football: status, leagues, bounded fixtures
  if (afSlots.length === 0) {
    results.push({
      provider: "api_football",
      operation: "status",
      ok: false,
      liveRequest: false,
      message: "No API_FOOTBALL_KEY_* configured",
    });
  } else {
    const engine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: countTransport("api_football"),
    });
    const client = createApiFootballClient(engine);

    const status = await client.status();
    const statusExtra: Record<string, unknown> = {};
    if (status.ok) {
      if (status.source.credentialEnvVar) {
        credentialCoverage.api_football.smokeTested = [
          status.source.credentialEnvVar,
        ];
        credentialCoverage.api_football.unverified =
          credentialCoverage.api_football.configured.filter(
            (e) => e !== status.source.credentialEnvVar,
          );
      }
      const data = status.data as {
        response?: Array<Record<string, unknown>>;
      };
      const resp0 = data.response?.[0] as
        | {
            subscription?: {
              plan?: string;
              requests?: { current?: number; limit_day?: number };
            };
            requests?: { current?: number; limit_day?: number };
          }
        | undefined;
      statusExtra.plan = resp0?.subscription?.plan ?? null;
      statusExtra.requestsCurrent =
        resp0?.subscription?.requests?.current ??
        resp0?.requests?.current ??
        null;
      statusExtra.requestsLimitDay =
        resp0?.subscription?.requests?.limit_day ??
        resp0?.requests?.limit_day ??
        null;
    }
    record("api_football", "status", status, statusExtra);

    if (status.ok && used.api_football < BUDGET.api_football) {
      const leagues = await client.leagues({ season: 2024 });
      record("api_football", "leagues?season=2024", leagues, {
        resultsField:
          leagues.ok &&
          typeof (leagues.data as { results?: number }).results === "number"
            ? (leagues.data as { results: number }).results
            : null,
      });
    }

    if (status.ok && used.api_football < BUDGET.api_football) {
      const fixtures = await client.fixtures({
        league: 39,
        season: 2024,
        next: 1,
      });
      record(
        "api_football",
        "fixtures?league=39&season=2024&next=1",
        fixtures,
      );
    }
  }

  // Football-Data.org
  if (fdSlots.length === 0) {
    results.push({
      provider: "football_data",
      operation: "competitions",
      ok: false,
      liveRequest: false,
      message: "No FOOTBALL_DATA_KEY_* configured",
    });
  } else {
    const engine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: countTransport("football_data"),
    });
    const client = createFootballDataClient(engine);

    const competitions = await client.competitions();
    if (competitions.ok && competitions.source.credentialEnvVar) {
      credentialCoverage.football_data.smokeTested = [
        competitions.source.credentialEnvVar,
      ];
      credentialCoverage.football_data.unverified =
        credentialCoverage.football_data.configured.filter(
          (e) => e !== competitions.source.credentialEnvVar,
        );
      const count = Array.isArray(
        (competitions.data as { competitions?: unknown[] }).competitions,
      )
        ? (competitions.data as { competitions: unknown[] }).competitions.length
        : null;
      record("football_data", "competitions", competitions, {
        competitionCount: count,
      });
    } else {
      record("football_data", "competitions", competitions);
    }

    if (competitions.ok && used.football_data < BUDGET.football_data) {
      const pl = await client.competition("PL");
      record("football_data", "competitions/PL", pl, {
        code: pl.ok ? (pl.data as { code?: string }).code ?? null : null,
        name: pl.ok ? (pl.data as { name?: string }).name ?? null : null,
      });
    }

    if (competitions.ok && used.football_data < BUDGET.football_data) {
      const standings = await client.competitionStandings("PL");
      record("football_data", "competitions/PL/standings", standings);
    }
  }

  // Wikidata — bounded entity label for Manchester United
  {
    const engine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: countTransport("wikidata"),
    });
    const client = createWikidataClient(engine);
    const entity = await client.entityById("Q18656");
    record("wikidata", "SPARQL entity Q18656", entity, {
      userAgent: "FootballHub/0.1 (phase4; contact via project ops)",
      bindingCount:
        entity.ok &&
        Array.isArray(
          (entity.data as { results?: { bindings?: unknown[] } }).results
            ?.bindings,
        )
          ? (entity.data as { results: { bindings: unknown[] } }).results
              .bindings.length
          : null,
    });
  }

  // Wikimedia Commons metadata only
  {
    const engine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: countTransport("wikimedia_commons"),
    });
    const client = createWikimediaClient(engine);
    const meta = await client.imageInfo("Manchester_United_FC_crest.svg");
    let licenseFields: Record<string, unknown> | null = null;
    if (meta.ok) {
      const pages = (meta.data as { query?: { pages?: Record<string, unknown> } })
        .query?.pages;
      const page = pages ? Object.values(pages)[0] : null;
      const info = (
        page as { imageinfo?: Array<Record<string, unknown>> } | null
      )?.imageinfo?.[0];
      const ext = info?.extmetadata as Record<string, { value?: string }> | undefined;
      licenseFields = {
        mime: info?.mime ?? null,
        width: info?.width ?? null,
        height: info?.height ?? null,
        size: info?.size ?? null,
        urlPresent: typeof info?.url === "string",
        licenseShortName: ext?.LicenseShortName?.value ?? null,
        artistPresent: Boolean(ext?.Artist?.value),
        attributionRequired: ext?.AttributionRequired?.value ?? null,
        note: "Metadata presence does not authorize reuse — verify license before R2 storage.",
      };
    }
    record(
      "wikimedia_commons",
      "imageinfo File:Manchester_United_FC_crest.svg",
      meta,
      licenseFields ?? undefined,
    );
  }

  // OpenFootball — one season JSON (static dataset)
  {
    const engine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: countTransport("openfootball"),
    });
    const client = createOpenFootballClient(engine);
    const dataset = await client.competitionSeason(
      "/openfootball/football.json/master/2024-25/en.1.json",
    );
    record("openfootball", "football.json 2024-25/en.1.json", dataset, {
      name:
        dataset.ok && typeof (dataset.data as { name?: string }).name === "string"
          ? (dataset.data as { name: string }).name
          : null,
      matchCount:
        dataset.ok && Array.isArray((dataset.data as { matches?: unknown[] }).matches)
          ? (dataset.data as { matches: unknown[] }).matches.length
          : null,
      license: "CC0-1.0 (openfootball/football.json)",
    });
  }

  // StatsBomb — competitions manifest only (no event dumps)
  {
    const engine = createApiEngine({
      store,
      retryPolicy: NO_RETRY,
      transport: countTransport("statsbomb"),
    });
    const client = createStatsBombClient(engine);
    const comps = await client.competitions();
    record("statsbomb", "open-data competitions.json", comps, {
      rows:
        comps.ok && Array.isArray(comps.data)
          ? comps.data.length
          : null,
      attribution:
        "Attribute StatsBomb; comply with open-data non-commercial terms",
    });
  }

  const totalUsed = Object.values(used).reduce((a, b) => a + b, 0);
  const failed = results.filter((r) => !r.ok);

  console.log(
    JSON.stringify(
      {
        ok: failed.length === 0,
        budgets: BUDGET,
        used,
        totalUsed,
        maxTotal: 18,
        withinBudget:
          totalUsed <= 18 &&
          (Object.keys(BUDGET) as ProviderKey[]).every(
            (k) => used[k] <= BUDGET[k],
          ),
        retriesDisabled: true,
        primaryDbWrites: false,
        credentialCoverage,
        discovery: {
          totalConfigured: discovery.totalConfigured,
          emptySkipped: discovery.emptySkipped,
          hasDuplicates: discovery.hasDuplicates,
          duplicateEnvVarGroups: discovery.duplicateGroups.map((g) => g.envVars),
        },
        results,
      },
      null,
      2,
    ),
  );

  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
