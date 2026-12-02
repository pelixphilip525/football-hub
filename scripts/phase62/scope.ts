/** Phase 6.2 execution scope and hard budgets. */

export const PHASE62_MAX_EXTERNAL_REQUESTS = 40;
export const PHASE62_MAX_RECORDS = 1500;
export const PHASE62_MAX_STORAGE_BYTES = 10 * 1024 * 1024;

/** @deprecated alias — use PHASE62_MAX_* */
export const PHASE62_PROPOSED_MAX_EXTERNAL_REQUESTS = PHASE62_MAX_EXTERNAL_REQUESTS;
export const PHASE62_PROPOSED_MAX_RECORDS = PHASE62_MAX_RECORDS;
export const PHASE62_PROPOSED_MAX_STORAGE_BYTES = PHASE62_MAX_STORAGE_BYTES;

export const PHASE62_BACKUP_OBJECT_KEY =
  "postgres/2026-12-02/phase611-post-repair.dump";
export const PHASE62_BACKUP_SHA256 =
  "b141700b136e3e159d7b4ab92829da7550d7ac6cb301edeccda425df0871df91";

export const FD_SECONDARY_LEAGUES = [
  { code: "PPL", name: "Primeira Liga", countryIso2: "PT" },
  { code: "DED", name: "Eredivisie", countryIso2: "NL" },
] as const;

export const FD_SECONDARY_CODES = ["PPL", "DED"] as const;

export const AF_SAUDI = {
  leagueId: 307,
  name: "Saudi Pro League",
  countryIso2: "SA",
  shortName: "SPL",
  seasonProbeOrder: [2025, 2026] as const,
  priorityClubNameHints: [
    "Al Nassr",
    "Al Hilal",
    "Al Ittihad",
    "Al Ahli",
    "Al Shabab",
    "Al Ettifaq",
    "Al Taawoun",
    "Al Fateh",
  ],
} as const;

export const EXPECTED_BASELINE_COUNTS = {
  countries: 12,
  regions: 2,
  competitions: 7,
  competitionSeasons: 8,
  clubIdentities: 120,
  clubProfiles: 120,
  missingClubProfiles: 0,
  participation: 120,
  stadiums: 113,
  matches: 380,
  fullTimeScores: 380,
  externalMappings: 765,
} as const;

/** Countries that may need ensuring before secondary imports (already likely present). */
export const PHASE62_COUNTRIES = [
  { iso2: "PT", iso3: "PRT", name: "Portugal" },
  { iso2: "NL", iso3: "NLD", name: "Netherlands" },
  { iso2: "SA", iso3: "SAU", name: "Saudi Arabia" },
  { iso2: "TR", iso3: "TUR", name: "Türkiye" },
  { iso2: "BE", iso3: "BEL", name: "Belgium" },
  { iso2: "AT", iso3: "AUT", name: "Austria" },
  { iso2: "GB", iso3: "GBR", name: "United Kingdom" },
] as const;

/** AF league search hints for unverified secondary leagues (bounded probes). */
export const AF_SECONDARY_PROBES = [
  { key: "super_lig", country: "Turkey", nameHint: "Super Lig", expectedClubsApprox: 18 },
  {
    key: "scottish_premiership",
    country: "Scotland",
    nameHint: "Premiership",
    expectedClubsApprox: 12,
  },
  {
    key: "belgian_pro_league",
    country: "Belgium",
    nameHint: "Pro League",
    expectedClubsApprox: 16,
  },
  {
    key: "austrian_bundesliga",
    country: "Austria",
    nameHint: "Bundesliga",
    expectedClubsApprox: 12,
  },
] as const;

/** FD free-tier competitions already observed in cached fd_competitions.json */
export const FD_SECONDARY_CONFIRMED = [
  {
    code: "PPL",
    name: "Primeira Liga",
    countryIso2: "PT",
    plan: "TIER_ONE",
    availability: "confirmed_in_cached_fd_competitions",
    expectedClubsApprox: 18,
  },
  {
    code: "DED",
    name: "Eredivisie",
    countryIso2: "NL",
    plan: "TIER_ONE",
    availability: "confirmed_in_cached_fd_competitions",
    expectedClubsApprox: 18,
  },
] as const;

/** Not present in cached Football-Data free competition list — require live verification. */
export const SECONDARY_UNVERIFIED = [
  {
    name: "Süper Lig",
    countryIso2: "TR",
    proposedProvider: "api_football",
    availability: "unverified",
    expectedClubsApprox: 18,
  },
  {
    name: "Scottish Premiership",
    countryIso2: "GB",
    associationCode: "SCO",
    proposedProvider: "api_football_or_openfootball",
    availability: "unverified",
    expectedClubsApprox: 12,
  },
  {
    name: "Belgian Pro League",
    countryIso2: "BE",
    proposedProvider: "api_football",
    availability: "unverified",
    expectedClubsApprox: 16,
  },
  {
    name: "Austrian Bundesliga",
    countryIso2: "AT",
    proposedProvider: "api_football",
    availability: "unverified",
    expectedClubsApprox: 12,
  },
] as const;

export const SAUDI_PLAN = {
  leagueId: 307,
  name: "Saudi Pro League",
  countryIso2: "SA",
  competitionExists: true,
  seasonExists: true,
  clubsPersisted: 0,
  rootCause:
    "Phase 6.1 called api_football /teams?league=307&season=2026 but payload was not cached and zero clubs were persisted — likely provider_error (HTTP 200 with errors) on free-plan teams access; league metadata succeeded.",
  proposedStrategy: [
    "On approved import: request AF teams for league 307 using verified accessible season (probe 2025 then 2026)",
    "Persist error payloads to .tmp cache even on failure for evidence",
    "Do not invent clubs; if AF denies teams, document restriction and evaluate OpenFootball/other permitted sources",
    "Every imported club must create club_profiles in the same writer path",
  ],
  expectedClubsApprox: 18,
} as const;
