import { z } from "zod";
import type { ApiEngine, EngineRequest } from "@/lib/api-management";

const manifestSchema = z.union([
  z.array(z.unknown()),
  z.record(z.string(), z.unknown()),
]);

/**
 * Static dataset adapter — not a live score provider.
 * Paths are placeholders against allowlisted GitHub raw hosts; use mocks in Phase 4.
 */
export function createOpenFootballClient(engine: ApiEngine) {
  function req(operation: string, path: string): EngineRequest {
    return {
      provider: "openfootball",
      operation,
      capability: "static_manifest",
      path,
      cacheTtlMs: 3_600_000,
    };
  }

  return {
    datasetManifest: (repoPath: string) =>
      engine.execute(req("of_manifest", repoPath), { schema: manifestSchema }),
    competitionSeason: (repoPath: string) =>
      engine.execute(
        {
          ...req("of_season", repoPath),
          capability: "historical_fixtures",
        },
        { schema: manifestSchema },
      ),
  };
}
