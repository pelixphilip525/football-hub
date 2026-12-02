/** Phase 6.3B hard budgets and candidate clubs. */

export const PHASE63B_MAX_EXTERNAL_REQUESTS = 30;
export const PHASE63B_MAX_RECORDS = 1000;
export const PHASE63B_MAX_STORAGE_BYTES = 5 * 1024 * 1024;

export const PHASE63B_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase62-post-repair-final.dump";
export const PHASE63B_BACKUP_SHA256 =
  "6fe61cdabc282973388e56d316a5e4ee380330d5c0af35fb6bfb04677128f85e";

export const EXPECTED_BASELINE = {
  countries: 12,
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
  externalIds: 1124,
  provenance: 1147,
  conflicts: 2,
  databaseBytes: 15_327_232,
} as const;

/** Ordered import preference: European FD first, Al Nassr last (Saudi conflict quarantine risk). */
export const CANDIDATE_CLUBS = [
  {
    key: "arsenal",
    nameHints: ["Arsenal FC", "Arsenal"],
    preferredSlugs: ["arsenal-fc"],
    excludeNameSubstrings: [] as string[],
    countryIso2: "GB",
    preferredProvider: "football_data" as const,
    fdTeamIdHint: 57,
    /** Verified against AF squads team.name before mapping write. */
    afTeamIdHint: 42,
  },
  {
    key: "manchester_city",
    nameHints: ["Manchester City FC", "Manchester City"],
    preferredSlugs: ["manchester-city-fc"],
    excludeNameSubstrings: [] as string[],
    countryIso2: "GB",
    preferredProvider: "football_data" as const,
    fdTeamIdHint: 65,
    afTeamIdHint: 50,
  },
  {
    key: "liverpool",
    nameHints: ["Liverpool FC", "Liverpool"],
    preferredSlugs: ["liverpool-fc"],
    excludeNameSubstrings: [] as string[],
    countryIso2: "GB",
    preferredProvider: "football_data" as const,
    fdTeamIdHint: 64,
    afTeamIdHint: 40,
  },
  {
    key: "real_madrid",
    nameHints: ["Real Madrid CF", "Real Madrid"],
    preferredSlugs: ["real-madrid-cf"],
    excludeNameSubstrings: [] as string[],
    countryIso2: "ES",
    preferredProvider: "football_data" as const,
    fdTeamIdHint: 86,
    afTeamIdHint: 541,
  },
  {
    key: "barcelona",
    nameHints: ["FC Barcelona", "Barcelona FC"],
    preferredSlugs: ["fc-barcelona"],
    excludeNameSubstrings: ["espanyol", "athletic"],
    countryIso2: "ES",
    preferredProvider: "football_data" as const,
    fdTeamIdHint: 81,
    afTeamIdHint: 529,
  },
  {
    key: "bayern_munich",
    nameHints: ["FC Bayern München", "Bayern München", "Bayern Munich"],
    preferredSlugs: ["fc-bayern-m-nchen", "fc-bayern-munchen"],
    excludeNameSubstrings: [] as string[],
    countryIso2: "DE",
    preferredProvider: "football_data" as const,
    fdTeamIdHint: 5,
    afTeamIdHint: 157,
  },
  {
    key: "psg",
    nameHints: ["Paris Saint-Germain FC", "Paris Saint-Germain", "Paris Saint Germain"],
    preferredSlugs: ["paris-saint-germain-fc"],
    excludeNameSubstrings: [] as string[],
    countryIso2: "FR",
    preferredProvider: "football_data" as const,
    fdTeamIdHint: 524,
    afTeamIdHint: 85,
  },
  {
    key: "al_nassr",
    nameHints: ["Al-Nassr", "Al Nassr"],
    preferredSlugs: ["al-nassr"],
    excludeNameSubstrings: [] as string[],
    countryIso2: "SA",
    preferredProvider: "api_football" as const,
    fdTeamIdHint: null,
    afTeamIdHint: 2939,
    saudiConflictQuarantine: true,
  },
] as const;
