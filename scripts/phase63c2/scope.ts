/** Phase 6.3C.2 hard budgets, baseline, and enrichment club scope. */

import { buildCompetitionIdentity } from "../../src/lib/ingestion/competition-identity";

export const PHASE63C2_MAX_EXTERNAL_REQUESTS = 30;
export const PHASE63C2_MAX_RECORDS = 1500;
export const PHASE63C2_MAX_STORAGE_BYTES = 5 * 1024 * 1024;

/** Verified recoverable backup from Phase 6.3C.1 restore. */
export const PHASE63C2_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase63b-post-import.dump";
export const PHASE63C2_BACKUP_SHA256 =
  "f79849946e3291530b1e689c6abc449e77e7bc67ff1c234aa8e923936c6116d1";
export const PHASE63C2_BACKUP_MANIFEST_KEY =
  "postgres/2026-12-02/phase63b-post-import.manifest.json";

/** Production UUIDs / keys from Phase 6.3C.1 integrity audit (verify before mutate). */
export const GERMAN_BUNDESLIGA = {
  competitionId: "ecda8dc1-59a2-4863-9389-731999729d2a",
  entityId: "681861b1-a2dc-4269-8445-77d8ed4172a4",
  slug: "bundesliga",
  atCountryId: "0e01a241-98e9-4ea6-b81e-1c89fe14b62a",
  deCountryId: "3b8104a1-ae4d-4397-af0e-af05fcbe35a6",
  oldCanonicalKey: "competition:bundesliga",
  /** Implemented identity rules (no guessed association code). */
  newCanonicalKey: buildCompetitionIdentity({
    name: "Bundesliga",
    competitionType: "league",
    countryIso2: "DE",
    gender: "male",
    presentationSlug: "bundesliga",
  }).canonicalKey,
} as const;

export const AUSTRIAN_BUNDESLIGA = {
  competitionId: "aacf4956-27ad-45bb-aa23-afee2fc8b86e",
  entityId: "8a0329f0-47d3-426f-abc3-18f9961e3f4a",
  slug: "austrian-bundesliga",
  atCountryId: "0e01a241-98e9-4ea6-b81e-1c89fe14b62a",
  oldCanonicalKey: "competition:austrian-bundesliga",
  newCanonicalKey: buildCompetitionIdentity({
    name: "Austrian Bundesliga",
    competitionType: "league",
    countryIso2: "AT",
    gender: "male",
    presentationSlug: "austrian-bundesliga",
  }).canonicalKey,
} as const;

export const SAUDI_AF307 = {
  conflictId: "908f2180-f259-4d32-92e9-9b3d677b0dcf",
  activeCompetitionId: "0e35dcf2-fed2-416e-b9dd-b888f83eab29",
  activeEntityId: "8d0a1a8f-bccb-457d-9e29-054f7bddd205",
  archivedCompetitionId: "4a719c6a-d3da-4991-8e9d-7d63e00bb885",
  archivedEntityId: "fe2c4270-7c4f-4e6b-9bb7-d3ab4bfc31e9",
  externalId: "307",
} as const;

export const STADIUM_AF1374 = {
  conflictId: "76a490eb-d40f-43ff-95b3-55197273ec58",
  liveEntityId: "79f237ef-8550-4511-b9e6-9281c75b0d6a",
  orphanEntityId: "411d4ab6-172a-429b-82e3-6697e8ff4564",
  orphanStadiumId: "adf9a262-0e1a-4b1c-900a-407250cab086",
} as const;

export const AL_NASSR = {
  clubId: "6140819e-46d4-436c-a3e7-06560d500bb8",
  entityId: "bbd20bfe-8774-416f-9dbc-075471f3f290",
  slug: "al-nassr",
  afTeamId: 2939,
} as const;

export const FD_QUOTA_CORRECTION = {
  providerCode: "football_data",
  groupName: "shared-default",
  previousDailyLimit: 10,
  newDailyLimit: 100,
  minuteLimit: 10,
} as const;

/** Expected production baseline before Phase 6.3C.2 mutations. */
export const EXPECTED_BASELINE = {
  countries: 14,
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
  players: 228,
  coaches: 13,
  playerPositions: 228,
  playerMemberships: 228,
  coachAppointments: 13,
  playerNationalities: 0,
  coachNationalities: 11,
  externalIds: 1372,
  provenance: 1388,
  openConflicts: 2,
  databaseBytes: 16_261_120,
} as const;

/** Seven EU clubs already imported — enrich only these existing players. */
export const ENRICHMENT_CLUBS = [
  {
    key: "arsenal",
    slug: "arsenal-fc",
    afTeamId: 42,
    fdTeamId: 57,
    seasonsPrefer: [2024, 2025, 2026],
  },
  {
    key: "manchester_city",
    slug: "manchester-city-fc",
    afTeamId: 50,
    fdTeamId: 65,
    seasonsPrefer: [2024, 2025, 2026],
  },
  {
    key: "liverpool",
    slug: "liverpool-fc",
    afTeamId: 40,
    fdTeamId: 64,
    seasonsPrefer: [2024, 2025, 2026],
  },
  {
    key: "real_madrid",
    slug: "real-madrid-cf",
    afTeamId: 541,
    fdTeamId: 86,
    seasonsPrefer: [2024, 2025, 2026],
  },
  {
    key: "barcelona",
    slug: "fc-barcelona",
    afTeamId: 529,
    fdTeamId: 81,
    seasonsPrefer: [2024, 2025, 2026],
  },
  {
    key: "bayern_munich",
    slug: "fc-bayern-m-nchen",
    afTeamId: 157,
    fdTeamId: 5,
    seasonsPrefer: [2024, 2025, 2026],
  },
  {
    key: "psg",
    slug: "paris-saint-germain-fc",
    afTeamId: 85,
    fdTeamId: 524,
    seasonsPrefer: [2024, 2025, 2026],
  },
] as const;

/** Reserve Al Nassr + probes; do not spend entire budget on one club. */
export const RESERVED_REQUESTS_AL_NASSR = 2;
export const RESERVED_REQUESTS_PROBE = 1;
export const MAX_PAGES_PER_CLUB = 4;
