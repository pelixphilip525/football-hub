/** Phase 6.3C.4B budgets, backup, and enrichment club scope. */

export const PHASE63C4B_MAX_EXTERNAL_REQUESTS = 30;
export const PHASE63C4B_MAX_RECORDS = 1500;
export const PHASE63C4B_MAX_STORAGE_BYTES = 5 * 1024 * 1024;
export const PHASE63C4B_MAX_CLUBS = 10;
export const PHASE63C4B_CHECKPOINT_PREFIX = "phase63c4b_";

export const PHASE63C4B_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase63c4a-post-enrich.dump";
export const PHASE63C4B_BACKUP_MANIFEST_KEY =
  "postgres/2026-12-02/phase63c4a-post-enrich.manifest.json";
export const PHASE63C4B_BACKUP_SHA256 =
  "51c0570a7aeb851ac06ad77aedb64e8f5e6a2352b09dec32242ed9afd1ffe038";

/** Production counts at Phase 6.3C.4A completion. */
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
  playerNationalities: 109,
  coachNationalities: 13,
  externalIds: 2162,
  provenance: 2294,
  openConflicts: 1,
  resolvedConflicts: 1,
  conflicts: 2,
  databaseBytes: 17_809_408,
  playersWithDob: 124,
} as const;

/** Group A: never received AF /players biographies in C.2 or 4A. */
export const GROUP_A_CLUBS = [
  {
    key: "atletico",
    preferredSlugs: ["club-atl-tico-de-madrid", "atletico-de-madrid", "atletico-madrid"],
    allowLive2024: true,
  },
  {
    key: "napoli",
    preferredSlugs: ["ssc-napoli", "napoli"],
    allowLive2024: true,
  },
  {
    key: "roma",
    preferredSlugs: ["as-roma", "roma"],
    allowLive2024: true,
  },
] as const;

/** Group B: C.2 already requested AF 2024 page 1 — reuse cache; do not re-request. */
export const GROUP_B_CLUBS = [
  { key: "arsenal", preferredSlugs: ["arsenal-fc", "arsenal"], allowLive2024: false },
  { key: "manchester_city", preferredSlugs: ["manchester-city-fc", "manchester-city"], allowLive2024: false },
  { key: "liverpool", preferredSlugs: ["liverpool-fc", "liverpool"], allowLive2024: false },
  { key: "real_madrid", preferredSlugs: ["real-madrid-cf", "real-madrid"], allowLive2024: false },
  { key: "barcelona", preferredSlugs: ["fc-barcelona", "barcelona"], allowLive2024: false },
  { key: "bayern", preferredSlugs: ["fc-bayern-munchen", "fc-bayern-m-nchen", "bayern-munich"], allowLive2024: false },
  { key: "psg", preferredSlugs: ["paris-saint-germain-fc", "paris-saint-germain"], allowLive2024: false },
] as const;

export const ENRICHMENT_CLUBS = [...GROUP_A_CLUBS, ...GROUP_B_CLUBS];

export const PHASE63C4C_CANDIDATES = [
  { key: "tottenham", preferredSlugs: ["tottenham-hotspur-fc", "tottenham-hotspur"] },
  { key: "newcastle", preferredSlugs: ["newcastle-united-fc", "newcastle-united"] },
  { key: "sevilla", preferredSlugs: ["sevilla-fc", "sevilla"] },
  { key: "leverkusen", preferredSlugs: ["bayer-04-leverkusen", "bayer-leverkusen"] },
  { key: "rb_leipzig", preferredSlugs: ["rb-leipzig"] },
  { key: "marseille", preferredSlugs: ["olympique-de-marseille", "marseille"] },
  { key: "monaco", preferredSlugs: ["as-monaco-fc", "as-monaco"] },
  { key: "flamengo", preferredSlugs: ["cr-flamengo", "flamengo"] },
  { key: "palmeiras", preferredSlugs: ["se-palmeiras", "palmeiras"] },
  { key: "corinthians", preferredSlugs: ["sc-corinthians-paulista", "corinthians"] },
] as const;
