/**
 * Deterministic database routing by logical responsibility.
 * Phase 3: one Neon PostgreSQL database with logical schemas.
 */

export type DatabaseRole =
  | "core"
  | "matches"
  | "statistics"
  | "history"
  | "ingestion"
  | "system"
  | "app";

export const DATABASE_SCHEMAS = {
  core: "core",
  matches: "matches",
  statistics: "statistics",
  history: "history",
  ingestion: "ingestion",
  system: "system",
  app: "app",
} as const satisfies Record<DatabaseRole, string>;

export const DATABASE_ROLE_ENV: Record<DatabaseRole, string> = {
  core: "DATABASE_CORE_URL",
  matches: "DATABASE_MATCHES_URL",
  statistics: "DATABASE_STATISTICS_URL",
  history: "DATABASE_HISTORY_URL",
  ingestion: "DATABASE_URL",
  system: "DATABASE_SYSTEM_URL",
  app: "DATABASE_URL",
};

export const ENTITY_DATABASE_ROLE = {
  entity_registry: "core",
  regions: "core",
  countries: "core",
  confederations: "core",
  competitions: "core",
  seasons: "core",
  competition_seasons: "core",
  competition_stages: "core",
  competition_groups: "core",
  competition_participants: "core",
  teams: "core",
  players: "core",
  coaches: "core",
  stadiums: "core",
  media_assets: "core",

  matches: "matches",
  match_events: "matches",
  match_lineups: "matches",
  match_officials: "matches",

  player_match_stats: "statistics",
  team_match_stats: "statistics",
  player_season_stats: "statistics",
  team_season_stats: "statistics",
  standings: "statistics",

  transfers: "history",
  trophies: "history",
  awards: "history",
  rivalries: "history",

  providers: "ingestion",
  external_entity_ids: "ingestion",
  sync_checkpoints: "ingestion",
  import_batches: "ingestion",
  data_conflicts: "ingestion",

  api_credential_refs: "system",
  api_quota_groups: "system",
  api_usage_daily: "system",
  rate_limit_windows: "system",
  sync_jobs: "system",
  job_runs: "system",
  distributed_locks: "system",
  infrastructure_meta: "system",
  storage_metrics: "system",
  system_logs: "system",

  user_profiles: "app",
  user_favorites: "app",
  user_preferences: "app",
  dream_xi_squads: "app",
} as const satisfies Record<string, DatabaseRole>;

export function resolveDatabaseRole(
  entityFamily: keyof typeof ENTITY_DATABASE_ROLE,
): DatabaseRole {
  return ENTITY_DATABASE_ROLE[entityFamily];
}

export function resolveDatabaseSchema(role: DatabaseRole): string {
  return DATABASE_SCHEMAS[role];
}

export function resolveDatabaseEnvVar(role: DatabaseRole): string {
  return DATABASE_ROLE_ENV[role];
}
