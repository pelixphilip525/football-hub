/** Phase 6.4D.2A limits and the post-6.4D.1-F production baseline. */

export const PHASE = "6.4d.2a";
export const MAX_EXTERNAL = 30;
export const MAX_DISCOVERY = 12;
export const MAX_RETRIEVAL = 18;
export const MAX_TEST_SQL_BYTES = 5 * 1024 * 1024;
export const MAX_NEW_RESTORE_DATABASES = 1;
export const DECIMAL_GB = 1_000_000_000;
export const BINARY_GIB = 1_073_741_824;

export const BACKUP_OBJECT_KEY = "postgres/2026-12-03/phase64d1f-uefa-finalized.dump";
export const BACKUP_SHA256 = "a0de1346fd9a866880121b864349fb60913f860e52fb2ed4de036ca14f258ee0";
export const BACKUP_BYTES = 7_979_007;
export const RESTORE_DATABASE = "football_hub_phase64d1f_finalized_restore";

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
  fixturesWithoutFt: 726,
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
  databaseBytes: 57327616,
  foreignKeys: 114,
  championsLeagueMatches: 503,
  extraTime: 9,
  penalties: 6,
} as const;

export const EXPECTED_MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
] as const;

export const FINALIZED_CLUB_MAPPINGS = [
  { name: "Celtic FC", fdId: "732" },
  { name: "Royal Antwerp FC", fdId: "1864" },
  { name: "Girona FC", fdId: "298" },
  { name: "Club Brugge KV", fdId: "851" },
] as const;
