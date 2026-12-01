import { z } from "zod";
import type { ApiEngine, EngineRequest } from "@/lib/api-management";

const jsonDoc = z.unknown();

/** StatsBomb Open Data — limited competitions; mock-only in Phase 4. */
export function createStatsBombClient(engine: ApiEngine) {
  function req(
    operation: string,
    capability: EngineRequest["capability"],
    path: string,
  ): EngineRequest {
    return {
      provider: "statsbomb",
      operation,
      capability,
      path,
      cacheTtlMs: 3_600_000,
    };
  }

  return {
    competitions: () =>
      engine.execute(
        req(
          "sb_competitions",
          "static_manifest",
          "/statsbomb/open-data/master/data/competitions.json",
        ),
        { schema: jsonDoc },
      ),
    matches: (competitionId: number, seasonId: number) =>
      engine.execute(
        req(
          "sb_matches",
          "historical_fixtures",
          `/statsbomb/open-data/master/data/matches/${competitionId}/${seasonId}.json`,
        ),
        { schema: jsonDoc },
      ),
    events: (matchId: number) =>
      engine.execute(
        req(
          "sb_events",
          "match_events",
          `/statsbomb/open-data/master/data/events/${matchId}.json`,
        ),
        { schema: jsonDoc },
      ),
    lineups: (matchId: number) =>
      engine.execute(
        req(
          "sb_lineups",
          "lineups",
          `/statsbomb/open-data/master/data/lineups/${matchId}.json`,
        ),
        { schema: jsonDoc },
      ),
  };
}
