/** Phase 6.4C budgets and Brazilian/Saudi historical scope. */

export const PHASE64C_MAX_EXTERNAL_REQUESTS = 40;
export const PHASE64C_MAX_ADDITIONAL_MATCHES = 3_500;
export const PHASE64C_MAX_NORMALIZED_RECORDS = 6_000;
export const PHASE64C_MAX_STORAGE_BYTES = 20 * 1024 * 1024;
export const PHASE64C_MAX_SEASON_DATASETS = 10;
export const PHASE64C_MAX_COMPETITIONS = 2;

export const PHASE64B_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase64b-secondary-history.dump";
export const PHASE64B_BACKUP_MANIFEST_KEY =
  "postgres/2026-12-02/phase64b-secondary-history.manifest.json";
export const PHASE64B_BACKUP_SHA256 =
  "38144d7a082be6c67361282b219b45c23a52f217e042ccbd97e6058871c5b845";

export const EXPECTED_MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
] as const;

export const EXPECTED_BASELINE = {
  countries: 27,
  regions: 2,
  competitions: 14,
  activeCompetitions: 13,
  coreSeasons: 8,
  competitionSeasons: 60,
  clubs: 355,
  profiles: 355,
  missingProfiles: 0,
  stadiums: 224,
  participants: 1050,
  matches: 14_507,
  fullTimeScores: 13_781,
  fixturesWithoutFt: 726,
  players: 951,
  coaches: 68,
  playerPositions: 944,
  playerNationalities: 300,
  coachNationalities: 13,
  playerMemberships: 951,
  coachAppointments: 41,
  externalIds: 16_407,
  provenance: 16_649,
  openConflicts: 1,
  resolvedConflicts: 1,
  applicationTables: 78,
  databaseBytes: 51_011_584,
  foreignKeys: 114,
} as const;

export const BRAZIL_YEARS = [2021, 2022, 2023, 2024, 2025] as const;
export const SAUDI_PROVIDER_SEASONS = [2021, 2022, 2023, 2024, 2025] as const;
export const AF_BRAZIL_LEAGUE_CANDIDATE = 71;
export const AF_SAUDI_LEAGUE = 307;
export const FD_BRAZIL_CODE = "BSA";

export const PREFERRED_RESTORE_DB = "football_hub_phase64b_secondary_restore";
export const FALLBACK_RESTORE_DB = "football_hub_phase64c_restore";
