import { MIB } from "../../src/lib/infrastructure/capacity";

export const PHASE = "6.4d.2c.1";
export const MAX_PROVIDER_REQUESTS = 0;
export const MAX_PRODUCTION_FOOTBALL_WRITES = 0;
export const MAX_NEW_RESTORE_DATABASES = 1;
export const MAX_TEST_SQL_BYTES = 5 * MIB;
export const MAX_PROJECTED_RESTORE_BYTES = 75 * MIB;
export const RESTORE_DATABASE = "football_hub_phase64d2b_international_restore";

export const BACKUP = {
  bucket: "football-hub-backups",
  objectKey: "postgres/2026-12-03/phase64d2b-international-history.dump",
  sha256: "ca3649a7978f445f2f488e1850f1073b29bb2ecca1782a95f34815f3e54903dc",
  bytes: 8_156_464,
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
  foreignKeys: 114,
  championsLeagueMatches: 503,
  internationalFixtures: 345,
  primarySqlBytes: 58_490_880,
} as const;

export const MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
] as const;

export const CLEANUP_CANDIDATES = [
  {
    name: "football_hub_phase64a_historical_restore",
    objectKey: "postgres/2026-12-02/phase64a-historical.dump",
    sha256: null as string | null,
  },
  {
    name: "football_hub_phase64c_restore",
    objectKey: "postgres/2026-12-02/phase64b-secondary-history.dump",
    sha256: null,
  },
  {
    name: "football_hub_phase64c_history_restore",
    objectKey: "postgres/2026-12-03/phase64c-brazil-saudi-history.dump",
    sha256: null,
  },
  {
    name: "football_hub_phase64d1_uefa_restore",
    objectKey: "postgres/2026-12-03/phase64d1-uefa-history.dump",
    sha256: "b5dfaacfee2c2be752f63ed8bae075cbab5350befdc69effee8595f51e6d917b",
  },
] as const;

export const PAGE_DRIFT_BYTES = MIB;
