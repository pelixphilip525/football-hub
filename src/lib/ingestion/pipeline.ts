/**
 * Centralized ingestion pipeline stages (Phase 5 implementation).
 * Frontend never calls providers directly — only canonical/cached services.
 */

export const INGESTION_STAGES = [
  "schedule",
  "retrieve",
  "validate_response",
  "normalize",
  "resolve_entities",
  "detect_duplicates",
  "reconcile",
  "quality_check",
  "upsert",
  "route_storage",
  "invalidate_cache",
  "report",
] as const;

export type IngestionStage = (typeof INGESTION_STAGES)[number];

export type SyncWorkload = "initial" | "continuous";

export const TARGET_REFRESH_INTERVALS = {
  liveScoresSeconds: [15, 30],
  matchEventsSeconds: [15, 30],
  teamMatchStatsSeconds: 60,
  playerMatchStatsSeconds: [60, 120],
  lineupsNearKickoffMinutes: [5, 10],
  upcomingFixturesMinutes: [30, 60],
  transfersHours: [1, 6],
  newsMinutes: [15, 30],
} as const;

export const ENTITY_MATCH_RULES = {
  player: "Never match solely by name; use provider IDs + birthdate/nationality/club context.",
  club: "Prefer provider ID + country + short name normalization.",
  match: "Competition + kickoff window + home/away team canonical IDs.",
  competition: "Provider ID + country + competition type.",
} as const;
