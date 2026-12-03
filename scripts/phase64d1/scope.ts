/** Phase 6.4D.1 budgets and UEFA club-competition scope. */

export const PHASE64D1_MAX_EXTERNAL_REQUESTS = 40;
export const PHASE64D1_MAX_COMPETITIONS = 3;
export const PHASE64D1_MAX_SEASONS_PER_COMPETITION = 5;
export const PHASE64D1_MAX_DATASETS = 15;
export const PHASE64D1_MAX_ADDITIONAL_MATCHES = 3_500;
export const PHASE64D1_MAX_NORMALIZED_RECORDS = 6_000;
export const PHASE64D1_MAX_STORAGE_BYTES = 20 * 1024 * 1024;

export const PHASE64C_BACKUP_OBJECT_KEY =
  "postgres/2026-12-03/phase64c-brazil-saudi-history.dump";
export const PHASE64C_BACKUP_MANIFEST_KEY =
  "postgres/2026-12-03/phase64c-brazil-saudi-history.manifest.json";
export const PHASE64C_BACKUP_SHA256 =
  "0d66f0ba85318aa21b0c3dfb391fa078551a90cf01bd6479ba8f89f37812622a";
export const PHASE64C_BACKUP_BYTES = 7_762_079;

export const OF_REVISION = "e6744429ee395bc86f247348c6184bb08d4eb361";
export const OF_LICENSE = "CC0-1.0";

export const EXPECTED_MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
] as const;

export const EXPECTED_BASELINE = {
  countries: 27,
  regions: 2,
  competitions: 14,
  activeCompetitions: 13,
  coreSeasons: 11,
  competitionSeasons: 67,
  clubs: 387,
  profiles: 387,
  missingProfiles: 0,
  stadiums: 224,
  participants: 1182,
  matches: 16_879,
  fullTimeScores: 16_153,
  fixturesWithoutFt: 726,
  players: 951,
  coaches: 68,
  playerPositions: 944,
  playerNationalities: 300,
  coachNationalities: 13,
  playerMemberships: 951,
  coachAppointments: 41,
  externalIds: 18_811,
  provenance: 19_021,
  openConflicts: 1,
  resolvedConflicts: 1,
  applicationTables: 78,
  databaseBytes: 56_246_272,
  foreignKeys: 114,
} as const;

export const APPROVED_SEASON_STARTS = [2021, 2022, 2023, 2024, 2025] as const;

export const APPROVED_COMPETITIONS = [
  {
    name: "UEFA Champions League",
    slug: "uefa-champions-league",
    ofFile: "uefa.cl.json",
  },
  {
    name: "UEFA Europa League",
    slug: "uefa-europa-league",
    ofFile: "uefa.el.json",
  },
  {
    name: "UEFA Conference League",
    slug: "uefa-conference-league",
    ofFile: "uefa.ecl.json",
  },
] as const;

export const PREFERRED_RESTORE_DB = "football_hub_phase64c_history_restore";
export const FALLBACK_RESTORE_DB = "football_hub_phase64d1_restore";
