/** Phase 6.3C.3B Batch B budgets, backup, and club candidates. */

export const PHASE63C3B_MAX_EXTERNAL_REQUESTS = 30;
export const PHASE63C3B_MAX_RECORDS = 2500;
export const PHASE63C3B_MAX_STORAGE_BYTES = 8 * 1024 * 1024;
export const PHASE63C3B_MAX_CLUBS = 10;
export const PHASE63C3B_MAX_NEW_CLUBS = 2;
export const PHASE63C3B_CHECKPOINT_PREFIX = "phase63c3b_";

export const PHASE63C3B_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase63c3a-post-import.dump";
export const PHASE63C3B_BACKUP_MANIFEST_KEY =
  "postgres/2026-12-02/phase63c3a-post-import.manifest.json";
export const PHASE63C3B_BACKUP_SHA256 =
  "122f9bf84c41e846540f5bdcb043ab103e599b0937f13c5f1e304324dc5e4b15";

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
  players: 646,
  coaches: 50,
  playerPositions: 646,
  playerMemberships: 646,
  coachAppointments: 36,
  playerNationalities: 60,
  coachNationalities: 13,
  externalIds: 1839,
  provenance: 1906,
  openConflicts: 1,
  resolvedConflicts: 1,
  conflicts: 2,
  databaseBytes: 17_170_432,
} as const;

export const BATCH_B_CLUBS = [
  {
    key: "leverkusen",
    countryIso2: "DE",
    nameHints: ["Bayer Leverkusen", "Bayer 04 Leverkusen", "Leverkusen"],
    preferredSlugs: ["bayer-04-leverkusen", "bayer-leverkusen"],
    excludeNameSubstrings: [] as string[],
    allowCreate: false,
  },
  {
    key: "rb_leipzig",
    countryIso2: "DE",
    nameHints: ["RB Leipzig", "RasenBallsport Leipzig"],
    preferredSlugs: ["rb-leipzig", "rasenballsport-leipzig"],
    excludeNameSubstrings: [] as string[],
    allowCreate: false,
  },
  {
    key: "marseille",
    countryIso2: "FR",
    nameHints: ["Olympique de Marseille", "Marseille", "Olympique Marseille"],
    preferredSlugs: ["olympique-de-marseille", "marseille"],
    excludeNameSubstrings: [] as string[],
    allowCreate: false,
  },
  {
    key: "monaco",
    countryIso2: "FR",
    nameHints: ["AS Monaco", "Monaco", "AS Monaco FC"],
    preferredSlugs: ["as-monaco-fc", "as-monaco", "monaco"],
    excludeNameSubstrings: [] as string[],
    allowCreate: false,
  },
  {
    key: "flamengo",
    countryIso2: "BR",
    nameHints: ["Flamengo", "CR Flamengo", "Clube de Regatas do Flamengo"],
    preferredSlugs: ["cr-flamengo", "flamengo"],
    excludeNameSubstrings: [] as string[],
    allowCreate: false,
  },
  {
    key: "palmeiras",
    countryIso2: "BR",
    nameHints: ["Palmeiras", "SE Palmeiras", "Sociedade Esportiva Palmeiras"],
    preferredSlugs: ["se-palmeiras", "palmeiras"],
    excludeNameSubstrings: [] as string[],
    allowCreate: false,
  },
  {
    key: "corinthians",
    countryIso2: "BR",
    nameHints: ["Corinthians", "SC Corinthians", "Sport Club Corinthians Paulista"],
    preferredSlugs: ["sc-corinthians-paulista", "corinthians"],
    excludeNameSubstrings: [] as string[],
    allowCreate: false,
  },
  {
    key: "al_hilal",
    countryIso2: "SA",
    nameHints: [
      "Al-Hilal",
      "Al Hilal",
      "Al Hilal Saudi",
      "Al-Hilal Saudi FC",
      "Al Hilal SFC",
    ],
    preferredSlugs: [
      "al-hilal",
      "al-hilal-saudi",
      "al-hilal-saudi-fc",
      "al-hilal-sfc",
    ],
    excludeNameSubstrings: [] as string[],
    allowCreate: true,
  },
  {
    key: "al_ittihad",
    countryIso2: "SA",
    nameHints: ["Al-Ittihad", "Al Ittihad", "Al-Ittihad FC", "Al Ittihad Jeddah"],
    preferredSlugs: ["al-ittihad", "al-ittihad-fc"],
    excludeNameSubstrings: [] as string[],
    allowCreate: false,
  },
  {
    key: "al_ahli",
    countryIso2: "SA",
    nameHints: [
      "Al-Ahli",
      "Al Ahli",
      "Al-Ahli Saudi",
      "Al Ahli Jeddah",
      "Al-Ahli Saudi FC",
    ],
    preferredSlugs: [
      "al-ahli",
      "al-ahli-saudi",
      "al-ahli-jeddah",
      "al-ahli-saudi-fc",
    ],
    excludeNameSubstrings: ["ahly"] as string[],
    allowCreate: true,
  },
] as const;
