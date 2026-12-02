/** Phase 6.3C.4C budgets, backup, and final ten-club scope. */

export const PHASE63C4C_MAX_EXTERNAL_REQUESTS = 5;
export const PHASE63C4C_MAX_RECORDS = 500;
export const PHASE63C4C_MAX_STORAGE_BYTES = 2 * 1024 * 1024;
export const PHASE63C4C_MAX_CLUBS = 10;
export const PHASE63C4C_CHECKPOINT_PREFIX = "phase63c4c_";

export const PHASE63C4C_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase63c4b-post-enrich.dump";
export const PHASE63C4C_BACKUP_MANIFEST_KEY =
  "postgres/2026-12-02/phase63c4b-post-enrich.manifest.json";
export const PHASE63C4C_BACKUP_SHA256 =
  "003015a2ba7de83c8d21bc3fbe70f9aae2ee6f721bc0db34719a31a8b55d8f3e";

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
  playerNationalities: 121,
  coachNationalities: 13,
  externalIds: 2162,
  provenance: 2311,
  openConflicts: 1,
  resolvedConflicts: 1,
  conflicts: 2,
  databaseBytes: 17_809_408,
  playersWithDob: 141,
} as const;

/** AF /players 2024 is justified: C.3A imported AF-mapped players; no prior /players cache. */
export const AF_LIVE_CLUBS = [
  { key: "tottenham", preferredSlugs: ["tottenham-hotspur-fc", "tottenham-hotspur"], allowLiveAf2024: true },
  { key: "newcastle", preferredSlugs: ["newcastle-united-fc", "newcastle-united"], allowLiveAf2024: true },
  { key: "sevilla", preferredSlugs: ["sevilla-fc", "sevilla"], allowLiveAf2024: true },
] as const;

/** FD-only player identities — reuse retained FD squads; no name-only AF matching. */
export const FD_RETAINED_CLUBS = [
  { key: "leverkusen", preferredSlugs: ["bayer-04-leverkusen", "bayer-leverkusen"], allowLiveAf2024: false },
  { key: "rb_leipzig", preferredSlugs: ["rb-leipzig"], allowLiveAf2024: false },
  { key: "marseille", preferredSlugs: ["olympique-de-marseille", "marseille"], allowLiveAf2024: false },
  { key: "monaco", preferredSlugs: ["as-monaco-fc", "as-monaco"], allowLiveAf2024: false },
  { key: "flamengo", preferredSlugs: ["cr-flamengo", "flamengo"], allowLiveAf2024: false },
  { key: "palmeiras", preferredSlugs: ["se-palmeiras", "palmeiras"], allowLiveAf2024: false },
  { key: "corinthians", preferredSlugs: ["sc-corinthians-paulista", "corinthians"], allowLiveAf2024: false },
] as const;

export const ENRICHMENT_CLUBS = [...AF_LIVE_CLUBS, ...FD_RETAINED_CLUBS];
