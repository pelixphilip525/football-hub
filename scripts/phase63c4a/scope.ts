/** Phase 6.3C.4A budgets, backup, and enrichment club scope. */

export const PHASE63C4A_MAX_EXTERNAL_REQUESTS = 30;
export const PHASE63C4A_MAX_RECORDS = 1500;
export const PHASE63C4A_MAX_STORAGE_BYTES = 5 * 1024 * 1024;
export const PHASE63C4A_MAX_CLUBS = 10;
export const PHASE63C4A_CHECKPOINT_PREFIX = "phase63c4a_";

export const PHASE63C4A_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase63c3b-post-import.dump";
export const PHASE63C4A_BACKUP_MANIFEST_KEY =
  "postgres/2026-12-02/phase63c3b-post-import.manifest.json";
export const PHASE63C4A_BACKUP_SHA256 =
  "8e5bdab8c8f363170ca15dae70da3ae6c604d2387afe4c9b3b2d381dc1aa2025";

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
  playerNationalities: 60,
  coachNationalities: 13,
  externalIds: 2162,
  provenance: 2230,
  openConflicts: 1,
  resolvedConflicts: 1,
  conflicts: 2,
  databaseBytes: 17_711_104,
} as const;

export const ENRICHMENT_CLUBS = [
  {
    key: "al_nassr",
    preferredSlugs: ["al-nassr"],
    nameHints: ["Al-Nassr", "Al Nassr"],
    seasonsPrefer: [2024, 2025] as const,
  },
  {
    key: "al_hilal",
    preferredSlugs: ["al-hilal-saudi-fc", "al-hilal"],
    nameHints: ["Al-Hilal Saudi FC", "Al Hilal"],
    seasonsPrefer: [2024, 2025] as const,
  },
  {
    key: "al_ittihad",
    preferredSlugs: ["al-ittihad-fc", "al-ittihad"],
    nameHints: ["Al-Ittihad FC", "Al Ittihad"],
    seasonsPrefer: [2024, 2025] as const,
  },
  {
    key: "al_ahli",
    preferredSlugs: ["al-ahli-jeddah", "al-ahli"],
    nameHints: ["Al-Ahli Jeddah", "Al Ahli"],
    seasonsPrefer: [2024, 2025] as const,
  },
  {
    key: "manchester_united",
    preferredSlugs: ["manchester-united-fc", "manchester-united"],
    nameHints: ["Manchester United"],
    seasonsPrefer: [2024, 2025] as const,
  },
  {
    key: "chelsea",
    preferredSlugs: ["chelsea-fc", "chelsea"],
    nameHints: ["Chelsea"],
    seasonsPrefer: [2024, 2025] as const,
  },
  {
    key: "juventus",
    preferredSlugs: ["juventus-fc", "juventus"],
    nameHints: ["Juventus"],
    seasonsPrefer: [2024, 2025] as const,
  },
  {
    key: "ac_milan",
    preferredSlugs: ["ac-milan", "milan"],
    nameHints: ["AC Milan"],
    seasonsPrefer: [2024, 2025] as const,
  },
  {
    key: "inter",
    preferredSlugs: ["fc-internazionale-milano", "inter"],
    nameHints: ["Inter", "Internazionale"],
    seasonsPrefer: [2024, 2025] as const,
  },
  {
    key: "dortmund",
    preferredSlugs: ["borussia-dortmund", "dortmund"],
    nameHints: ["Borussia Dortmund"],
    seasonsPrefer: [2024, 2025] as const,
  },
] as const;

/** Phase 6.3C.4B candidate audit only — no live requests. */
export const PHASE63C4B_CANDIDATES = [
  { key: "arsenal", preferredSlugs: ["arsenal-fc", "arsenal"] },
  { key: "manchester_city", preferredSlugs: ["manchester-city-fc", "manchester-city"] },
  { key: "liverpool", preferredSlugs: ["liverpool-fc", "liverpool"] },
  { key: "real_madrid", preferredSlugs: ["real-madrid-cf", "real-madrid"] },
  { key: "barcelona", preferredSlugs: ["fc-barcelona", "barcelona"] },
  { key: "bayern", preferredSlugs: ["fc-bayern-munchen", "bayern-munich", "fc-bayern-m-nchen"] },
  { key: "psg", preferredSlugs: ["paris-saint-germain-fc", "paris-saint-germain"] },
  { key: "atletico", preferredSlugs: ["club-atl-tico-de-madrid", "atletico-de-madrid"] },
  { key: "napoli", preferredSlugs: ["ssc-napoli", "napoli"] },
  { key: "roma", preferredSlugs: ["as-roma", "roma"] },
] as const;
