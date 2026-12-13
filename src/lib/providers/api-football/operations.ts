import { z } from "zod";
import type { ApiEngine } from "@/lib/api-management";
import type { EngineRequest } from "@/lib/api-management";

const envelope = z.object({
  get: z.string().optional(),
  results: z.number().optional(),
  errors: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]).optional(),
  response: z.unknown(),
});

export type ApiFootballClient = ReturnType<typeof createApiFootballClient>;

function op(
  operation: string,
  capability: EngineRequest["capability"],
  path: string,
  query?: EngineRequest["query"],
): EngineRequest {
  return {
    provider: "api_football",
    operation,
    capability,
    path,
    query,
    cacheTtlMs: 60_000,
  };
}

/**
 * Typed API-Football operations (mocked via engine transport in Phase 4).
 * Parses provider-level errors even when HTTP is 200.
 */
export function createApiFootballClient(engine: ApiEngine) {
  async function get(req: EngineRequest) {
    const result = await engine.execute(req, { schema: envelope });
    if (!result.ok) return result;
    const errors = result.data.errors;
    const hasErrors =
      (Array.isArray(errors) && errors.length > 0) ||
      (errors && typeof errors === "object" && Object.keys(errors).length > 0);
    if (hasErrors) {
      const detail = Array.isArray(errors)
        ? JSON.stringify(errors).slice(0, 500)
        : JSON.stringify(errors).slice(0, 500);
      return {
        ok: false as const,
        errorClass: "provider_error" as const,
        message: `API-Football returned errors payload: ${detail}`,
        retryable: false,
        errors,
      };
    }
    return result;
  }

  return {
    status: () => get(op("status", "provider_status", "/status")),
    countries: () => get(op("countries", "countries", "/countries")),
    leagues: (query?: { id?: number; season?: number; country?: string }) =>
      get(op("leagues", "competition_discovery", "/leagues", query)),
    teams: (query: { id?: number; league?: number; season?: number }) =>
      get(op("teams", "teams", "/teams", query)),
    venues: (query: { id?: number; name?: string }) =>
      get(op("venues", "venues", "/venues", query)),
    fixtures: (query: {
      id?: number;
      live?: string;
      date?: string;
      league?: number;
      season?: number;
      team?: number;
      next?: number;
      last?: number;
      ids?: string;
    }) => get(op("fixtures", "historical_fixtures", "/fixtures", query)),
    liveFixtures: () =>
      get(op("fixtures_live", "live_scores", "/fixtures", { live: "all" })),
    fixtureEvents: (fixtureId: number) =>
      get(op("fixture_events", "match_events", "/fixtures/events", { fixture: fixtureId })),
    fixtureLineups: (fixtureId: number) =>
      get(op("fixture_lineups", "lineups", "/fixtures/lineups", { fixture: fixtureId })),
    fixtureStatistics: (fixtureId: number) =>
      get(
        op("fixture_statistics", "team_statistics", "/fixtures/statistics", {
          fixture: fixtureId,
        }),
      ),
    fixturePlayers: (fixtureId: number) =>
      get(
        op("fixture_players", "player_statistics", "/fixtures/players", {
          fixture: fixtureId,
        }),
      ),
    standings: (league: number, season: number) =>
      get(op("standings", "standings", "/standings", { league, season })),
    players: (query: { id?: number; team?: number; season?: number; page?: number }) =>
      get(op("players", "players", "/players", query)),
    squads: (team: number) => get(op("squads", "squads", "/players/squads", { team })),
    coaches: (query: { id?: number; team?: number }) =>
      get(op("coaches", "coaches", "/coachs", query)),
    transfers: (query: { player?: number; team?: number }) =>
      get(op("transfers", "transfers", "/transfers", query)),
    topScorers: (league: number, season: number) =>
      get(op("top_scorers", "top_scorers", "/players/topscorers", { league, season })),
    topAssists: (league: number, season: number) =>
      get(op("top_assists", "top_assists", "/players/topassists", { league, season })),
    trophies: (query: { player?: number; coach?: number }) =>
      get(op("trophies", "trophies", "/trophies", query)),
  };
}
