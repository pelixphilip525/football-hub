/** Phase 6.4D.1-F limits and the post-6.4D.1-R production baseline. */

export const RESUME_PHASE = "6.4d.1-f";
export const MAX_HTTP = 12;
export const MAX_MATCHES = 51;
export const MAX_NORMALIZED = 500;
export const MAX_STORAGE_BYTES = 2 * 1024 * 1024;
export const MAX_NEW_CLUBS = 0;
export const MAX_NEW_MAPPINGS = 4;

export const BACKUP_OBJECT_KEY = "postgres/2026-12-03/phase64d1-uefa-history.dump";
export const BACKUP_MANIFEST_KEY = "postgres/2026-12-03/phase64d1-uefa-history.manifest.json";
export const BACKUP_SHA256 = "b5dfaacfee2c2be752f63ed8bae075cbab5350befdc69effee8595f51e6d917b";
export const BACKUP_BYTES = 7_955_957;
export const RESTORE_DATABASE = "football_hub_phase64d1_uefa_restore";

export const CL_DATASETS = [
  { year: 2023, label: "2023/24", sha256: "3584b91d4624d6b79cb90d6d717de6357073a1bdeab8023dd1cbb31490cc29e9" },
  { year: 2024, label: "2024/25", sha256: "1544614455fc30a1b07060dd3221981f3a8654defdb5697fd69730795890bd2e" },
  { year: 2025, label: "2025/26", sha256: "e0492ec52276ca36aaa10f0348638c3f7b0717de6a731cd3bf43b4879cd98a0d" },
] as const;

export const APPROVED_CLUBS = [
  { name: "Celtic FC", fdId: "732", expectedIso2: "SCT" as const, openFootballCountry: "SCO" as const },
  { name: "Royal Antwerp FC", fdId: "1864", expectedIso2: "BE" as const, openFootballCountry: null },
  { name: "Girona FC", fdId: "298", expectedIso2: "ES" as const, openFootballCountry: "ESP" as const },
  { name: "Club Brugge KV", fdId: "851", expectedIso2: "BE" as const, openFootballCountry: "BEL" as const },
] as const;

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
  participants: 1280,
  matches: 17331,
  fullTimeScores: 16605,
  fixturesWithoutFt: 726,
  players: 951,
  coaches: 68,
  playerPositions: 944,
  playerNationalities: 300,
  coachNationalities: 13,
  playerMemberships: 951,
  coachAppointments: 41,
  externalIds: 19281,
  provenance: 19473,
  openConflicts: 1,
  resolvedConflicts: 1,
  applicationTables: 78,
  databaseBytes: 57196544,
  foreignKeys: 114,
} as const;

export const EXPECTED_MIGRATION_HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
] as const;
