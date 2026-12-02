/** Phase 6.2 proposed competition scope — planning only until owner approval. */

export const PHASE62_PROPOSED_MAX_EXTERNAL_REQUESTS = 40;
export const PHASE62_PROPOSED_MAX_RECORDS = 1500;
export const PHASE62_PROPOSED_MAX_STORAGE_BYTES = 10 * 1024 * 1024;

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
