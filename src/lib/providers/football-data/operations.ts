import { z } from "zod";
import type { ApiEngine, EngineRequest } from "@/lib/api-management";

const passthrough = z.unknown();

function op(
  operation: string,
  capability: EngineRequest["capability"],
  path: string,
  query?: EngineRequest["query"],
): EngineRequest {
  return {
    provider: "football_data",
    operation,
    capability,
    path,
    query,
    cacheTtlMs: 120_000,
  };
}

export function createFootballDataClient(engine: ApiEngine) {
  const get = (req: EngineRequest) => engine.execute(req, { schema: passthrough });

  return {
    competitions: () => get(op("competitions", "competition_discovery", "/competitions")),
    competition: (code: string) =>
      get(op("competition", "competition_discovery", `/competitions/${code}`)),
    competitionTeams: (code: string) =>
      get(op("competition_teams", "teams", `/competitions/${code}/teams`)),
    competitionMatches: (
      code: string,
      query?: { season?: number; status?: string; matchday?: number; dateFrom?: string; dateTo?: string },
    ) =>
      get(
        op("competition_matches", "historical_fixtures", `/competitions/${code}/matches`, query),
      ),
    competitionStandings: (code: string, query?: { season?: number }) =>
      get(op("competition_standings", "standings", `/competitions/${code}/standings`, query)),
    competitionScorers: (code: string) =>
      get(op("competition_scorers", "top_scorers", `/competitions/${code}/scorers`)),
    match: (id: number) =>
      get(op("match", "historical_fixtures", `/matches/${id}`)),
    team: (id: number) => get(op("team", "teams", `/teams/${id}`)),
    person: (id: number) => get(op("person", "person_info", `/persons/${id}`)),
  };
}
