export const COLLECTOR_PROBE_BUDGET = 30;
export const COLLECTOR_PROBE_APPROVAL = "OWNER_COLLECTOR_PROBE_OK";

export const PROBE_SKIPPED = [
  "football_data_events",
  "football_data_lineups",
  "api_football_live",
  "api_football_season_2025_or_later",
  "api_football_next",
  "rss",
  "wikimedia_media_bytes",
] as const;

export type ProbeStep = {
  id: string;
  provider: "api_football" | "statsbomb";
  operation: string;
};

export function fixedProbeSteps(): ProbeStep[] {
  return [
    { id: "af-status", provider: "api_football", operation: "status" },
    { id: "af-fixtures-pl-2024", provider: "api_football", operation: "fixtures" },
    { id: "af-squad-pl-2024", provider: "api_football", operation: "squads" },
    { id: "af-players-pl-2024", provider: "api_football", operation: "players" },
    { id: "af-coaches", provider: "api_football", operation: "coaches" },
    { id: "af-transfers", provider: "api_football", operation: "transfers" },
    { id: "sb-competitions", provider: "statsbomb", operation: "competitions" },
  ];
}

export function fixtureSampleSteps(fixtureId: number): ProbeStep[] {
  return [
    { id: `af-events-${fixtureId}`, provider: "api_football", operation: "fixture_events" },
    { id: `af-lineups-${fixtureId}`, provider: "api_football", operation: "fixture_lineups" },
    { id: `af-statistics-${fixtureId}`, provider: "api_football", operation: "fixture_statistics" },
    { id: `af-player-statistics-${fixtureId}`, provider: "api_football", operation: "fixture_players" },
  ];
}

export function assertProbeBudget(steps: ProbeStep[]) {
  const blocked = steps.filter((step) => step.provider !== "api_football" && step.provider !== "statsbomb");
  return {
    ok: steps.length <= COLLECTOR_PROBE_BUDGET && blocked.length === 0,
    requests: steps.length,
    budget: COLLECTOR_PROBE_BUDGET,
  };
}
