import { MIB } from "../../src/lib/infrastructure/capacity";

export const PHASE = "6.4d.3a";
export const RESTORE_DATABASE = "football_hub_phase64d2c2_copa_america_restore";
export const MAX_EXTERNAL = 40;
export const MAX_DISCOVERY = 25;
export const MAX_RETRIEVAL = 15;
export const MAX_RETAINED_FIXTURES = 5_000;
export const MAX_PRODUCTION_WRITES = 0;
export const MAX_TEST_SQL_BYTES = 5 * MIB;
export const MAX_NEW_RESTORE_DATABASES = 1;
export const MAX_RESTORE_SQL_BYTES = 75 * MIB;
export const MAX_DATABASE_DELETIONS = 0;
export const PRIMARY_GROWTH_BYTES = 0;

export const BACKUP = {
  bucket: "football-hub-backups",
  objectKey: "postgres/2026-12-03/phase64d2c2-copa-america-history.dump",
  sha256: "cce3d3feecf914a1ddfe70673009ad582984a94b535b276584b2c3882014bc1a",
  bytes: 8_187_307,
} as const;

export const BASELINE = {
  countries: 27,
  regions: 2,
  competitions: 18,
  activeCompetitions: 17,
  coreSeasons: 16,
  competitionSeasons: 78,
  clubs: 404,
  clubProfiles: 404,
  nationalTeams: 66,
  nationalProfiles: 66,
  stadiums: 224,
  participants: 1480,
  matches: 17787,
  fullTimeScores: 17052,
  fixturesWithoutRegulation: 735,
  extraTime: 44,
  shootouts: 36,
  players: 951,
  coaches: 68,
  positions: 944,
  playerNationalities: 300,
  coachNationalities: 13,
  memberships: 951,
  appointments: 41,
  applicationTables: 78,
  foreignKeys: 114,
  championsLeagueMatches: 503,
  internationalFixtures: 345,
  copa2021: 28,
  copa2024: 32,
  primarySqlBytes: 58_662_912,
  testSqlBytes: 23_724_032,
} as const;

export const MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
] as const;

export const ANCHORS = {
  alHilal: "b18eae3a-acf1-45db-8854-41ebe3e91f66",
  alAhli: "39818f41-24b0-48b3-ae14-68830f93ef6a",
  saudiConflict: "908f2180-f259-4d32-92e9-9b3d677b0dcf",
  stadiumConflict: "76a490eb-d40f-43ff-95b3-55197273ec58",
} as const;
