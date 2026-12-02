/** Phase 6.3C.3A Batch A budgets, backup, and club candidates. */

export const PHASE63C3A_MAX_EXTERNAL_REQUESTS = 30;
export const PHASE63C3A_MAX_RECORDS = 2500;
export const PHASE63C3A_MAX_STORAGE_BYTES = 8 * 1024 * 1024;
export const PHASE63C3A_MAX_CLUBS = 12;
export const PHASE63C3A_RESERVED_DISCOVERY = 6;

export const PHASE63C3A_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase63c2-post-import.dump";
export const PHASE63C3A_BACKUP_MANIFEST_KEY =
  "postgres/2026-12-02/phase63c2-post-import.manifest.json";
/** Full SHA-256 from docs/ops/phase63c2-backup-evidence.json — do not abbreviate. */
export const PHASE63C3A_BACKUP_SHA256 =
  "9f85f86fe893c39f47ce3634bf5df6ac5fc3c72dba98efd136c4d81d9102cf99";

/** Exact production counts at Phase 6.3C.2 completion (restore + baseline). */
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
  players: 259,
  coaches: 17,
  playerPositions: 259,
  playerMemberships: 259,
  coachAppointments: 17,
  playerNationalities: 60,
  coachNationalities: 13,
  externalIds: 1407,
  provenance: 1486,
  openConflicts: 1,
  resolvedConflicts: 1,
  /** Total conflict rows (open + resolved) */
  conflicts: 2,
  /** From phase63c2-import-evidence after.databaseBytes */
  databaseBytes: 16_474_112,
} as const;

/**
 * Batch A candidates — resolve via DB; AF hints are verification aids only
 * (must match provider team name before mapping write).
 */
export const BATCH_A_CLUBS = [
  {
    key: "manchester_united",
    countryIso2: "GB",
    nameHints: ["Manchester United", "Manchester United FC", "Man United"],
    preferredSlugs: ["manchester-united-fc", "manchester-united"],
    excludeNameSubstrings: ["city"] as string[],
    afTeamIdHint: 33,
    fdTeamIdHint: 66,
  },
  {
    key: "chelsea",
    countryIso2: "GB",
    nameHints: ["Chelsea", "Chelsea FC"],
    preferredSlugs: ["chelsea-fc", "chelsea"],
    excludeNameSubstrings: [] as string[],
    afTeamIdHint: 49,
    fdTeamIdHint: 61,
  },
  {
    key: "tottenham",
    countryIso2: "GB",
    nameHints: ["Tottenham Hotspur", "Tottenham", "Spurs"],
    preferredSlugs: ["tottenham-hotspur-fc", "tottenham-hotspur"],
    excludeNameSubstrings: [] as string[],
    afTeamIdHint: 47,
    fdTeamIdHint: 73,
  },
  {
    key: "newcastle",
    countryIso2: "GB",
    nameHints: ["Newcastle United", "Newcastle"],
    preferredSlugs: ["newcastle-united-fc", "newcastle-united"],
    excludeNameSubstrings: [] as string[],
    afTeamIdHint: 34,
    fdTeamIdHint: 67,
  },
  {
    key: "atletico_madrid",
    countryIso2: "ES",
    nameHints: ["Atlético de Madrid", "Atletico Madrid", "Club Atlético de Madrid"],
    preferredSlugs: ["club-atl-tico-de-madrid", "atletico-de-madrid", "atletico-madrid"],
    excludeNameSubstrings: ["athletic"] as string[],
    afTeamIdHint: 530,
    fdTeamIdHint: 78,
  },
  {
    key: "sevilla",
    countryIso2: "ES",
    nameHints: ["Sevilla", "Sevilla FC"],
    preferredSlugs: ["sevilla-fc", "sevilla"],
    excludeNameSubstrings: [] as string[],
    afTeamIdHint: 536,
    fdTeamIdHint: 559,
  },
  {
    key: "juventus",
    countryIso2: "IT",
    nameHints: ["Juventus", "Juventus FC"],
    preferredSlugs: ["juventus-fc", "juventus"],
    excludeNameSubstrings: [] as string[],
    afTeamIdHint: 496,
    fdTeamIdHint: 109,
  },
  {
    key: "inter",
    countryIso2: "IT",
    nameHints: ["Inter", "Inter Milan", "FC Internazionale Milano", "Internazionale"],
    preferredSlugs: ["fc-internazionale-milano", "inter", "inter-milan"],
    excludeNameSubstrings: [] as string[],
    afTeamIdHint: 505,
    fdTeamIdHint: 108,
  },
  {
    key: "ac_milan",
    countryIso2: "IT",
    nameHints: ["AC Milan", "Milan", "Associazione Calcio Milan"],
    preferredSlugs: ["ac-milan", "milan"],
    excludeNameSubstrings: ["inter"] as string[],
    afTeamIdHint: 489,
    fdTeamIdHint: 98,
  },
  {
    key: "roma",
    countryIso2: "IT",
    nameHints: ["AS Roma", "Roma"],
    preferredSlugs: ["as-roma", "roma"],
    excludeNameSubstrings: [] as string[],
    afTeamIdHint: 497,
    fdTeamIdHint: 100,
  },
  {
    key: "napoli",
    countryIso2: "IT",
    nameHints: ["Napoli", "SSC Napoli"],
    preferredSlugs: ["ssc-napoli", "napoli"],
    excludeNameSubstrings: [] as string[],
    afTeamIdHint: 492,
    fdTeamIdHint: 113,
  },
  {
    key: "dortmund",
    countryIso2: "DE",
    nameHints: ["Borussia Dortmund", "Dortmund", "BVB"],
    preferredSlugs: ["borussia-dortmund", "dortmund"],
    excludeNameSubstrings: ["mönchengladbach", "monchengladbach"] as string[],
    afTeamIdHint: 165,
    fdTeamIdHint: 4,
  },
] as const;

/** Batch B — audit only; do not import. */
export const BATCH_B_CLUBS = [
  {
    key: "leverkusen",
    countryIso2: "DE",
    nameHints: ["Bayer Leverkusen", "Leverkusen"],
    preferredSlugs: ["bayer-04-leverkusen", "bayer-leverkusen"],
  },
  {
    key: "rb_leipzig",
    countryIso2: "DE",
    nameHints: ["RB Leipzig", "RasenBallsport Leipzig"],
    preferredSlugs: ["rb-leipzig", "rasenballsport-leipzig"],
  },
  {
    key: "marseille",
    countryIso2: "FR",
    nameHints: ["Olympique de Marseille", "Marseille", "OM"],
    preferredSlugs: ["olympique-de-marseille", "marseille"],
  },
  {
    key: "monaco",
    countryIso2: "FR",
    nameHints: ["AS Monaco", "Monaco"],
    preferredSlugs: ["as-monaco-fc", "as-monaco", "monaco"],
  },
  {
    key: "flamengo",
    countryIso2: "BR",
    nameHints: ["Flamengo", "CR Flamengo"],
    preferredSlugs: ["cr-flamengo", "flamengo"],
  },
  {
    key: "palmeiras",
    countryIso2: "BR",
    nameHints: ["Palmeiras", "SE Palmeiras"],
    preferredSlugs: ["se-palmeiras", "palmeiras"],
  },
  {
    key: "corinthians",
    countryIso2: "BR",
    nameHints: ["Corinthians", "SC Corinthians"],
    preferredSlugs: ["sc-corinthians-paulista", "corinthians"],
  },
  {
    key: "al_hilal",
    countryIso2: "SA",
    nameHints: ["Al-Hilal", "Al Hilal"],
    preferredSlugs: ["al-hilal", "al-hilal-saudi"],
  },
  {
    key: "al_ittihad",
    countryIso2: "SA",
    nameHints: ["Al-Ittihad", "Al Ittihad"],
    preferredSlugs: ["al-ittihad", "al-ittihad-fc"],
  },
  {
    key: "al_ahli",
    countryIso2: "SA",
    nameHints: ["Al-Ahli", "Al Ahli"],
    preferredSlugs: ["al-ahli", "al-ahli-saudi"],
  },
] as const;
