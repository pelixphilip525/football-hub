import type { IngestionWorkload } from "./dependency-graph";
import { INGESTION_DEPENDENCY_ORDER, prerequisitesFor } from "./dependency-graph";

export type JobCatalogEntry = {
  workload: IngestionWorkload;
  jobKeyPrefix: string;
  priority: number;
  maxAttempts: number;
  essential: boolean;
  description: string;
  prerequisites: IngestionWorkload[];
};

const DESCRIPTIONS: Record<IngestionWorkload, string> = {
  country_discovery: "Discover and upsert countries/regions",
  region_discovery: "Discover regions",
  competition_discovery: "Discover competitions in approved scope",
  season_discovery: "Discover competition seasons and stages",
  team_sync: "Synchronize clubs and national teams",
  stadium_sync: "Synchronize stadiums",
  player_sync: "Synchronize players",
  coach_sync: "Synchronize coaches",
  membership_sync: "Synchronize player/coach memberships",
  squad_sync: "Synchronize seasonal squads",
  fixture_sync: "Synchronize fixtures/matches",
  match_detail_sync: "Synchronize match details and scores",
  event_sync: "Synchronize match events",
  lineup_sync: "Synchronize lineups",
  statistics_sync: "Synchronize match and season statistics",
  standings_sync: "Synchronize standings",
  transfer_sync: "Synchronize transfers",
  historical_metadata_sync: "Synchronize awards/trophies/champions",
  media_metadata_sync: "Synchronize licensed media metadata only",
  historical_backfill: "Controlled historical backfill (nonessential)",
};

const NONESSENTIAL = new Set<IngestionWorkload>([
  "historical_backfill",
  "media_metadata_sync",
  "historical_metadata_sync",
]);

/** Higher priority = lower number (runs sooner). */
export function buildJobCatalog(): JobCatalogEntry[] {
  return INGESTION_DEPENDENCY_ORDER.map((workload, index) => ({
    workload,
    jobKeyPrefix: `ingest:${workload}`,
    priority: 10 + index,
    maxAttempts: 5,
    essential: !NONESSENTIAL.has(workload),
    description: DESCRIPTIONS[workload],
    prerequisites: prerequisitesFor(workload),
  }));
}

export function getJobCatalogEntry(workload: IngestionWorkload): JobCatalogEntry {
  const entry = buildJobCatalog().find((e) => e.workload === workload);
  if (!entry) throw new Error(`Unknown workload: ${workload}`);
  return entry;
}

export function makeJobKey(
  workload: IngestionWorkload,
  parts: { provider: string; competitionId?: string; seasonLabel?: string },
): string {
  const bits = [parts.provider, parts.competitionId, parts.seasonLabel].filter(Boolean);
  return `ingest:${workload}:${bits.join(":")}`;
}
