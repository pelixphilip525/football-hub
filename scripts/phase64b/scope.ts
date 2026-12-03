/** Phase 6.4B budgets, backup, and secondary historical import scope. */

export const PHASE64B_MAX_EXTERNAL_REQUESTS = 40;
export const PHASE64B_MAX_ADDITIONAL_MATCHES = 6_000;
export const PHASE64B_MAX_NORMALIZED_RECORDS = 10_000;
export const PHASE64B_MAX_STORAGE_BYTES = 30 * 1024 * 1024;
export const PHASE64B_MAX_SEASON_DATASETS = 30;
export const PHASE64B_MAX_COMPETITIONS = 6;

export const PHASE64A_HISTORICAL_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase64a-historical.dump";
export const PHASE64A_HISTORICAL_BACKUP_MANIFEST_KEY =
  "postgres/2026-12-02/phase64a-historical.manifest.json";
export const PHASE64A_HISTORICAL_BACKUP_SHA256 =
  "e5e98d70a0827cc3a32bb91acd6d9e92266cb035e301a432df1619cddfc74641";

export const PHASE64A_VERIFIED_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase63c4c-post-enrich.dump";
export const PHASE64A_VERIFIED_BACKUP_SHA256 =
  "e40b063a0b1c7dc7b2dacf1dcfa8f2097d9932401545e565816450dccffd2bf7";

export const OPENFOOTBALL_LICENSE = "CC0-1.0 (openfootball/football.json)";
export const OPENFOOTBALL_REPO = "openfootball/football.json";
export const OPENFOOTBALL_REVISION = "e6744429ee395bc86f247348c6184bb08d4eb361";

export const EXPECTED_MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
] as const;

export const EXPECTED_BASELINE = {
  countries: 27,
  regions: 2,
  competitions: 14,
  activeCompetitions: 13,
  competitionSeasons: 39,
  coreSeasons: 8,
  clubs: 282,
  profiles: 282,
  missingProfiles: 0,
  stadiums: 224,
  participants: 717,
  matches: 8_908,
  fullTimeScores: 8_774,
  players: 951,
  coaches: 68,
  playerPositions: 944,
  playerMemberships: 951,
  coachAppointments: 41,
  playerNationalities: 300,
  coachNationalities: 13,
  externalIds: 10_735,
  provenance: 11_050,
  openConflicts: 1,
  resolvedConflicts: 1,
  conflicts: 2,
  applicationTables: 78,
  databaseBytes: 38_879_232,
  playersWithDob: 352,
  foreignKeys: 114,
} as const;

export const APPROVED_COMPETITIONS = [
  {
    name: "Eredivisie",
    ofFile: "nl.1.json",
    countryIso2: "NL",
    slug: "eredivisie",
    priority: 1,
  },
  {
    name: "Primeira Liga",
    ofFile: "pt.1.json",
    countryIso2: "PT",
    slugHints: ["primeira-liga", "liga-portugal"],
    slug: "primeira-liga",
    priority: 1,
  },
  {
    name: "Austrian Bundesliga",
    ofFile: "at.1.json",
    countryIso2: "AT",
    slug: "austrian-bundesliga",
    priority: 2,
  },
  {
    name: "Belgian Pro League",
    ofFile: "be.1.json",
    countryIso2: "BE",
    slugHints: ["belgian-pro-league", "jupiler-pro-league", "pro-league-belgium"],
    slug: "jupiler-pro-league",
    priority: 3,
  },
  {
    name: "Scottish Premiership",
    ofFile: "sco.1.json",
    countryIso2: "GB",
    slugHints: ["scottish-premiership", "premiership"],
    slug: "premiership",
    priority: 3,
  },
  {
    name: "Süper Lig",
    ofFile: "tr.1.json",
    countryIso2: "TR",
    slug: "super-lig",
    priority: 3,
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

export const PREFERRED_RESTORE_DB = "football_hub_phase64a_historical_restore";
export const FALLBACK_RESTORE_DB = "football_hub_phase64b_restore";
