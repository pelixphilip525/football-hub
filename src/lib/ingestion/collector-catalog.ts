export const COLLECTOR_CATEGORIES = [
  "players",
  "squads",
  "coaches",
  "events",
  "lineups",
  "match_statistics",
  "player_statistics",
  "coach_statistics",
  "transfers",
  "awards",
  "trophies",
  "history",
  "rivalries",
  "news",
] as const;

export type CollectorCategory = (typeof COLLECTOR_CATEGORIES)[number];

export type CollectorStatus =
  | "implemented_verified"
  | "implemented_incomplete"
  | "read_only"
  | "missing"
  | "provider_restricted"
  | "schema_blocked";

export type CollectorEntry = {
  category: CollectorCategory;
  status: CollectorStatus;
  existing: string;
  provider: string;
  retrieval: false;
  productionWrites: false;
  note: string;
};

export const COLLECTOR_CATALOG: CollectorEntry[] = [
  { category: "players", status: "implemented_incomplete", existing: "bulkPersistPlayers and historical player import", provider: "api_football", retrieval: false, productionWrites: false, note: "Canonical player writes exist. A recurring missing-player pass is not approved." },
  { category: "squads", status: "implemented_incomplete", existing: "player membership persistence from the historical import", provider: "api_football", retrieval: false, productionWrites: false, note: "Historical membership is distinct from a current squad. No new squad retrieval is enabled." },
  { category: "coaches", status: "implemented_incomplete", existing: "coach persistence from the historical import", provider: "api_football", retrieval: false, productionWrites: false, note: "A coach is not inferred from an incomplete appointment date." },
  { category: "events", status: "provider_restricted", existing: "read repository listMatchEvents", provider: "football_data", retrieval: false, productionWrites: false, note: "Football-Data.org match events are restricted on the current plan. No event writer is activated." },
  { category: "lineups", status: "provider_restricted", existing: "read repository listMatchLineups", provider: "football_data", retrieval: false, productionWrites: false, note: "Football-Data.org lineups are restricted on the current plan. Omitted later responses must not delete stored lineups." },
  { category: "match_statistics", status: "missing", existing: "statistics.team_match_statistics schema", provider: "api_football", retrieval: false, productionWrites: false, note: "The table exists. A writer is not activated. A missing statistic stays unknown." },
  { category: "player_statistics", status: "missing", existing: "statistics.player_season_statistics schema", provider: "api_football", retrieval: false, productionWrites: false, note: "Season aggregates are not collected. Provider definitions are not combined." },
  { category: "coach_statistics", status: "missing", existing: "statistics.coach_season_statistics schema", provider: "none", retrieval: false, productionWrites: false, note: "No permitted source is wired. The category stays unavailable." },
  { category: "transfers", status: "implemented_incomplete", existing: "scripts/transfers-collect.ts and transfer normalization", provider: "api_football", retrieval: false, productionWrites: false, note: "Undisclosed fees stay undisclosed. Rumours are not completed transfers. Retrieval stays off." },
  { category: "awards", status: "read_only", existing: "history.awards schema and history-collect dry run", provider: "api_football", retrieval: false, productionWrites: false, note: "Winners are not invented." },
  { category: "trophies", status: "read_only", existing: "history.trophies schema and history-collect dry run", provider: "api_football", retrieval: false, productionWrites: false, note: "Trophy counts are not invented." },
  { category: "history", status: "read_only", existing: "scripts/history-collect.ts", provider: "api_football", retrieval: false, productionWrites: false, note: "A stored appearance is not a legend." },
  { category: "rivalries", status: "read_only", existing: "rivalry pages over stored rows", provider: "none", retrieval: false, productionWrites: false, note: "A head-to-head pairing is not designated a rivalry." },
  { category: "news", status: "implemented_incomplete", existing: "scripts/news-collect.ts and the RSS parser", provider: "rss", retrieval: false, productionWrites: false, note: "Every registered source is disabled. Full articles are not stored." },
];

export function collectorEntry(category: string): CollectorEntry | null {
  return COLLECTOR_CATALOG.find((item) => item.category === category) ?? null;
}

export function buildCollectorPlan(category: string) {
  const entry = collectorEntry(category);
  if (!entry) {
    return { ok: false as const, requests: 0, retrieval: false, productionWrites: false, blockers: ["unknown_category"] };
  }
  return {
    ok: true as const,
    ...entry,
    requests: 0,
    blockers: ["retrieval_not_enabled"],
    scheduler: "off",
    worker: "off",
  };
}
