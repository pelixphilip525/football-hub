import { MIB } from "../../src/lib/infrastructure/capacity";

export const PHASE = "6.4d.2c.2";
export const PROVIDER = "openfootball";
export const MAX_EXTERNAL = 15;
export const MAX_DISCOVERY = 8;
export const MAX_RETRIEVAL = 7;
export const MAX_NEW_MATCHES = 60;
export const MAX_NATIONAL_TEAMS = 16;
export const MAX_COMPETITIONS = 1;
export const MAX_COMPETITION_SEASONS = 2;
export const MAX_INGESTION_RECORDS = 500;
export const MAX_PRIMARY_SQL_BYTES = 3 * MIB;
export const MAX_TEST_SQL_BYTES = 3 * MIB;
/** TEST neondb size before the 6.4D.2C.2 rehearsal, from the prior integrity check. */
export const TEST_SQL_AT_PHASE_START = 23_134_208;
export const MAX_NEW_RESTORE_DATABASES = 0;
export const MAX_DATABASE_DELETIONS = 0;

export const COMPETITION = {
  slug: "copa-america",
  name: "CONMEBOL Copa América",
  confederationCode: "CONMEBOL",
} as const;

export const RETAINED_2021 = {
  relativePath: ".tmp/phase64d2a/copa-america-2021--brazil_copa.txt",
  sourcePath: "2021--brazil/copa.txt",
  sha256: "bb76760d901ae009ff0f77b30324dc8f9d00bcf5f47fec5c4bfc5f7752b3c6a4",
} as const;

export const PRIOR_BACKUP = {
  bucket: "football-hub-backups",
  objectKey: "postgres/2026-12-03/phase64d2b-international-history.dump",
  sha256: "ca3649a7978f445f2f488e1850f1073b29bb2ecca1782a95f34815f3e54903dc",
  bytes: 8_156_464,
  database: "football_hub_phase64d2b_international_restore",
  sqlBytes: 51_265_536,
  previousReference: "football_hub_phase64d1f_finalized_restore",
} as const;

export const EXPECTED = {
  countries: 27,
  regions: 2,
  competitions: 17,
  activeCompetitions: 16,
  coreSeasons: 15,
  competitionSeasons: 76,
  clubs: 404,
  clubProfiles: 404,
  nationalTeams: 62,
  nationalProfiles: 62,
  stadiums: 224,
  participants: 1454,
  matches: 17727,
  fullTimeScores: 16992,
  fixturesWithoutRegulation: 735,
  extraTime: 43,
  shootouts: 29,
  players: 951,
  coaches: 68,
  positions: 944,
  playerNationalities: 300,
  coachNationalities: 13,
  memberships: 951,
  appointments: 41,
  externalIds: 19743,
  provenance: 19939,
  openConflicts: 1,
  resolvedConflicts: 1,
  applicationTables: 78,
  championsLeagueMatches: 503,
  internationalFixtures: 345,
  primarySqlBytes: 58_490_880,
} as const;

export const MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
] as const;

export const CONSOLE_REQUIRED = [
  "current plan",
  "current storage limit",
  "current displayed storage usage",
  "whether storage is project-wide or branch-specific",
  "current compute consumption",
  "current compute limit",
  "current branch count",
  "TEST branch expiration",
  "restore branch expiration",
] as const;
