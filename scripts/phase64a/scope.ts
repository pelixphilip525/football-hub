/** Phase 6.4A budgets, backup, and historical import scope. */

export const PHASE64A_MAX_EXTERNAL_REQUESTS = 40;
export const PHASE64A_MAX_ADDITIONAL_MATCHES = 10_000;
export const PHASE64A_MAX_NORMALIZED_RECORDS = 15_000;
export const PHASE64A_MAX_STORAGE_BYTES = 40 * 1024 * 1024;
export const PHASE64A_MAX_SEASON_DATASETS = 25;
export const PHASE64A_CHECKPOINT_PREFIX = "phase64a_";

export const PHASE64A_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase63c4c-post-enrich.dump";
export const PHASE64A_BACKUP_MANIFEST_KEY =
  "postgres/2026-12-02/phase63c4c-post-enrich.manifest.json";
export const PHASE64A_BACKUP_SHA256 =
  "e40b063a0b1c7dc7b2dacf1dcfa8f2097d9932401545e565816450dccffd2bf7";

export const EXPECTED_MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
] as const;

/** Backup-time / current production baseline from Phase 6.3C.4C close. */
export const EXPECTED_BASELINE = {
  countries: 27,
  regions: 2,
  competitions: 14,
  activeCompetitions: 13,
  competitionSeasons: 15,
  clubs: 237,
  profiles: 237,
  missingProfiles: 0,
  stadiums: 224,
  participants: 253,
  matches: 380,
  fullTimeScores: 380,
  players: 951,
  coaches: 68,
  playerPositions: 944,
  playerMemberships: 951,
  coachAppointments: 41,
  playerNationalities: 300,
  coachNationalities: 13,
  externalIds: 2162,
  provenance: 2522,
  openConflicts: 1,
  resolvedConflicts: 1,
  conflicts: 2,
  databaseBytes: 17_956_864,
  playersWithDob: 352,
} as const;

export const APPROVED_COMPETITIONS = [
  {
    name: "Premier League",
    ofFile: "en.1.json",
    countryIso2: "GB",
    slugHints: ["premier-league"],
  },
  {
    name: "La Liga",
    ofFile: "es.1.json",
    countryIso2: "ES",
    slugHints: ["la-liga", "primera-division"],
  },
  {
    name: "Serie A",
    ofFile: "it.1.json",
    countryIso2: "IT",
    slugHints: ["serie-a"],
  },
  {
    name: "Bundesliga",
    ofFile: "de.1.json",
    countryIso2: "DE",
    slugHints: ["bundesliga"],
  },
  {
    name: "Ligue 1",
    ofFile: "fr.1.json",
    countryIso2: "FR",
    slugHints: ["ligue-1"],
  },
] as const;

export const PROPOSED_SEASONS = [
  "2021-22",
  "2022-23",
  "2023-24",
  "2024-25",
  "2025-26",
] as const;

export const FORBIDDEN_SEASON = "2026-27";

export const OPENFOOTBALL_LICENSE = "CC0-1.0 (openfootball/football.json)";
export const OPENFOOTBALL_REPO = "openfootball/football.json";
