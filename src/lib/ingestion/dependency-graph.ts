/**
 * Dependency-aware ingestion job ordering.
 * Independent jobs may run when prerequisites are satisfied.
 */

export const INGESTION_DEPENDENCY_ORDER = [
  "country_discovery",
  "region_discovery",
  "competition_discovery",
  "season_discovery",
  "team_sync",
  "stadium_sync",
  "player_sync",
  "coach_sync",
  "membership_sync",
  "squad_sync",
  "fixture_sync",
  "match_detail_sync",
  "event_sync",
  "lineup_sync",
  "statistics_sync",
  "standings_sync",
  "transfer_sync",
  "historical_metadata_sync",
  "media_metadata_sync",
  "historical_backfill",
] as const;

export type IngestionWorkload = (typeof INGESTION_DEPENDENCY_ORDER)[number];

const DEPENDS_ON: Record<IngestionWorkload, IngestionWorkload[]> = {
  country_discovery: [],
  region_discovery: [],
  competition_discovery: ["country_discovery"],
  season_discovery: ["competition_discovery"],
  team_sync: ["country_discovery", "competition_discovery"],
  stadium_sync: ["country_discovery", "team_sync"],
  player_sync: ["country_discovery"],
  coach_sync: ["country_discovery"],
  membership_sync: ["player_sync", "coach_sync", "team_sync", "season_discovery"],
  squad_sync: ["membership_sync", "season_discovery"],
  fixture_sync: ["season_discovery", "team_sync"],
  match_detail_sync: ["fixture_sync"],
  event_sync: ["fixture_sync", "player_sync"],
  lineup_sync: ["fixture_sync", "player_sync"],
  statistics_sync: ["fixture_sync", "player_sync"],
  standings_sync: ["season_discovery", "team_sync"],
  transfer_sync: ["player_sync", "team_sync"],
  historical_metadata_sync: ["competition_discovery", "team_sync", "player_sync"],
  media_metadata_sync: ["team_sync", "player_sync"],
  historical_backfill: ["fixture_sync", "event_sync", "standings_sync"],
};

export function prerequisitesFor(workload: IngestionWorkload): IngestionWorkload[] {
  return [...DEPENDS_ON[workload]];
}

export function canRunWorkload(
  workload: IngestionWorkload,
  completed: ReadonlySet<string>,
): boolean {
  return prerequisitesFor(workload).every((p) => completed.has(p));
}

export function topologicalLayers(): IngestionWorkload[][] {
  const remaining = new Set<IngestionWorkload>(INGESTION_DEPENDENCY_ORDER);
  const completed = new Set<string>();
  const layers: IngestionWorkload[][] = [];
  while (remaining.size > 0) {
    const layer = [...remaining].filter((w) => canRunWorkload(w, completed));
    if (layer.length === 0) {
      throw new Error("Cycle or unsatisfiable dependency in ingestion graph");
    }
    layers.push(layer);
    for (const w of layer) {
      remaining.delete(w);
      completed.add(w);
    }
  }
  return layers;
}
