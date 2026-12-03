export const PHASE = "6.4d.2b";
export const MAX_EXTERNAL = 20;
export const MAX_PRODUCTION_MATCHES = 345;
export const MAX_NATIONAL_TEAMS = 100;
export const MAX_COMPETITIONS = 2;
export const MAX_COMPETITION_SEASONS = 6;
export const MAX_INGESTION_RECORDS = 2000;
export const MAX_PRIMARY_SQL_BYTES = 5 * 1024 * 1024;
export const MAX_TEST_SQL_BYTES = 5 * 1024 * 1024;
export const MAX_NEW_RESTORE_DATABASES = 0;
export const DECIMAL_GB = 1_000_000_000;
export const BINARY_GIB = 1_073_741_824;
export const PAGE_DRIFT_BYTES = 1024 * 1024;

export const PRIOR_BACKUP = {
  objectKey: "postgres/2026-12-03/phase64d1f-uefa-finalized.dump",
  sha256: "a0de1346fd9a866880121b864349fb60913f860e52fb2ed4de036ca14f258ee0",
  bytes: 7_979_007,
  database: "football_hub_phase64d1f_finalized_restore",
} as const;

export const EXPECTED_BASELINE = {
  countries: 27,
  regions: 2,
  competitions: 15,
  activeCompetitions: 14,
  coreSeasons: 11,
  competitionSeasons: 70,
  clubs: 404,
  profiles: 404,
  stadiums: 224,
  participants: 1286,
  matches: 17382,
  fullTimeScores: 16656,
  players: 951,
  coaches: 68,
  playerPositions: 944,
  playerNationalities: 300,
  coachNationalities: 13,
  playerMemberships: 951,
  coachAppointments: 41,
  externalIds: 19336,
  provenance: 19532,
  openConflicts: 1,
  resolvedConflicts: 1,
  applicationTables: 78,
  championsLeagueMatches: 503,
} as const;

export const PROVIDER = "openfootball";
export const LICENSE = "CC0-1.0";
