/**
 * Phase 6.1 dry-run import planner — does not execute requests or writes.
 */

export type PlannedImportStep = {
  id: string;
  provider: "api_football" | "football_data" | "openfootball" | "wikidata";
  operation: string;
  endpointOrDataset: string;
  competition?: string;
  season?: string;
  dependencies: string[];
  estimatedApiRequests: number;
  expectedRecords: number;
  maximumRecords: number;
  expectedRecordCategories: string[];
  estimatedStorageBytes: number;
  coverageRestrictions: string[];
  licensingRestrictions: string[];
  requiredWriters: string[];
  requiredQuota: { provider: string; sharedGroupHint: string; dailyBudgetHint: number };
};

export type ImportPlan = {
  version: 1;
  scope: string;
  steps: PlannedImportStep[];
  totals: {
    estimatedApiRequests: number;
    expectedRecords: number;
    maximumRecords: number;
    estimatedStorageBytes: number;
  };
  notes: string[];
  exclusions: string[];
};

const PRIMARY_LEAGUES = [
  { code: "PL", name: "Premier League", country: "England", afIdHint: "39", fdCode: "PL" },
  { code: "PD", name: "La Liga", country: "Spain", afIdHint: "140", fdCode: "PD" },
  { code: "SA", name: "Serie A", country: "Italy", afIdHint: "135", fdCode: "SA" },
  { code: "BL1", name: "Bundesliga", country: "Germany", afIdHint: "78", fdCode: "BL1" },
  { code: "FL1", name: "Ligue 1", country: "France", afIdHint: "61", fdCode: "FL1" },
  { code: "BSA", name: "Brasileirão Série A", country: "Brazil", afIdHint: "71", fdCode: "BSA" },
  { code: "SPL", name: "Saudi Pro League", country: "Saudi Arabia", afIdHint: "307", fdCode: null },
] as const;

/**
 * Preferred representative historical fixture dataset.
 * Verified downloadable path from Phase 4.1 live smoke (not the logical competition path):
 * `https://raw.githubusercontent.com/openfootball/football.json/master/2024-25/en.1.json`
 * Engine path used by provider adapter: `/openfootball/football.json/master/2024-25/en.1.json`
 * Season mapping: folder `2024-25` + file `en.1.json` → Premier League 2024–25 (380 matches, CC0).
 */
export const PHASE61_REPRESENTATIVE_FIXTURES = {
  provider: "openfootball" as const,
  dataset: "openfootball/football.json/master/2024-25/en.1.json",
  competition: "Premier League",
  season: "2024-25",
  expectedMatches: 380,
  maximumMatches: 400,
  notes: [
    "Use verified football.json path 2024-25/en.1.json — do not assume england/1-premierleague/... is downloadable",
    "Historical participants may differ from current season clubs — resolve per fixture",
    "Missing kickoff must not unsafe-merge distinct fixtures",
  ],
};

export function buildPhase6InitialImportPlan(input?: {
  seasonLabel?: string;
  representativeCompetitionCode?: string;
}): ImportPlan {
  const seasonLabel = input?.seasonLabel ?? "current_or_latest_permitted";
  const representative =
    PRIMARY_LEAGUES.find((l) => l.code === (input?.representativeCompetitionCode ?? "PL")) ??
    PRIMARY_LEAGUES[0]!;
  const of = PHASE61_REPRESENTATIVE_FIXTURES;

  const steps: PlannedImportStep[] = [
    {
      id: "countries_scope",
      provider: "wikidata",
      operation: "country_identity_bootstrap",
      endpointOrDataset: "SPARQL country ISO2 within Football Hub geography",
      dependencies: [],
      estimatedApiRequests: 1,
      expectedRecords: 40,
      maximumRecords: 80,
      expectedRecordCategories: ["country"],
      estimatedStorageBytes: 50_000,
      coverageRestrictions: ["Approved project geography only"],
      licensingRestrictions: ["Wikidata CC0"],
      requiredWriters: ["country"],
      requiredQuota: {
        provider: "wikidata",
        sharedGroupHint: "wikidata-default",
        dailyBudgetHint: 50,
      },
    },
    {
      id: "af_countries",
      provider: "api_football",
      operation: "countries",
      endpointOrDataset: "GET /countries",
      dependencies: ["countries_scope"],
      estimatedApiRequests: 1,
      expectedRecords: 40,
      maximumRecords: 250,
      expectedRecordCategories: ["country"],
      estimatedStorageBytes: 30_000,
      coverageRestrictions: ["Map into approved ISO2 set; do not expand regions"],
      licensingRestrictions: ["API-Football ToS — no republish of raw feeds"],
      requiredWriters: ["country"],
      requiredQuota: {
        provider: "api_football",
        sharedGroupHint: "api_football-shared",
        dailyBudgetHint: 25,
      },
    },
    {
      id: "competitions_primary",
      provider: "football_data",
      operation: "competitions",
      endpointOrDataset: "GET /v4/competitions",
      dependencies: ["countries_scope"],
      estimatedApiRequests: 1,
      expectedRecords: 7,
      maximumRecords: 20,
      expectedRecordCategories: ["competition"],
      estimatedStorageBytes: 40_000,
      coverageRestrictions: ["Seven primary domestic leagues; FD may lack Saudi"],
      licensingRestrictions: ["Football-Data.org attribution"],
      requiredWriters: ["competition"],
      requiredQuota: {
        provider: "football_data",
        sharedGroupHint: "football_data-shared",
        dailyBudgetHint: 10,
      },
    },
    {
      id: "af_leagues_fill",
      provider: "api_football",
      operation: "leagues_by_country",
      endpointOrDataset: "GET /leagues?country={name}",
      competition: "primary_seven",
      season: seasonLabel,
      dependencies: ["af_countries", "competitions_primary"],
      estimatedApiRequests: 7,
      expectedRecords: 14,
      maximumRecords: 40,
      expectedRecordCategories: ["competition", "competition_season"],
      estimatedStorageBytes: 80_000,
      coverageRestrictions: [
        "Free plan: do not assume historical season filters (last/next may be plan-restricted)",
        "Prefer current/most recent permitted season only for live providers",
      ],
      licensingRestrictions: ["API-Football ToS"],
      requiredWriters: ["competition", "competition_season"],
      requiredQuota: {
        provider: "api_football",
        sharedGroupHint: "api_football-shared",
        dailyBudgetHint: 25,
      },
    },
    {
      id: "teams_clubs_current",
      provider: "football_data",
      operation: "teams_for_competition",
      endpointOrDataset: "GET /v4/competitions/{code}/teams",
      competition: "primary_seven",
      season: seasonLabel,
      dependencies: ["competitions_primary"],
      estimatedApiRequests: 6,
      expectedRecords: 140,
      maximumRecords: 220,
      expectedRecordCategories: ["club", "team", "participation"],
      estimatedStorageBytes: 400_000,
      coverageRestrictions: [
        "Current participating clubs only for this step",
        "Include Saudi via AF if FD missing",
      ],
      licensingRestrictions: ["Football-Data.org"],
      requiredWriters: ["club", "team", "participation"],
      requiredQuota: {
        provider: "football_data",
        sharedGroupHint: "football_data-shared",
        dailyBudgetHint: 10,
      },
    },
    {
      id: "af_saudi_clubs",
      provider: "api_football",
      operation: "teams_for_league",
      endpointOrDataset: "GET /teams?league=307&season={year}",
      competition: "Saudi Pro League",
      season: seasonLabel,
      dependencies: ["af_leagues_fill"],
      estimatedApiRequests: 1,
      expectedRecords: 18,
      maximumRecords: 30,
      expectedRecordCategories: ["club", "participation"],
      estimatedStorageBytes: 60_000,
      coverageRestrictions: ["Only if Football-Data lacks Saudi coverage"],
      licensingRestrictions: ["API-Football ToS"],
      requiredWriters: ["club", "participation"],
      requiredQuota: {
        provider: "api_football",
        sharedGroupHint: "api_football-shared",
        dailyBudgetHint: 25,
      },
    },
    {
      id: "stadiums_wikidata",
      provider: "wikidata",
      operation: "stadium_identity_for_clubs",
      endpointOrDataset: "SPARQL stadium bindings for club Q-ids",
      dependencies: ["teams_clubs_current"],
      estimatedApiRequests: 2,
      expectedRecords: 120,
      maximumRecords: 200,
      expectedRecordCategories: ["stadium"],
      estimatedStorageBytes: 100_000,
      coverageRestrictions: ["Available stadium metadata only — no media binaries"],
      licensingRestrictions: ["Wikidata CC0"],
      requiredWriters: ["stadium"],
      requiredQuota: {
        provider: "wikidata",
        sharedGroupHint: "wikidata-default",
        dailyBudgetHint: 50,
      },
    },
    {
      id: "openfootball_pl_2024_25",
      provider: "openfootball",
      operation: "dataset_fixtures_results",
      endpointOrDataset: of.dataset,
      competition: of.competition,
      season: of.season,
      dependencies: ["teams_clubs_current"],
      estimatedApiRequests: 2,
      expectedRecords: of.expectedMatches + 20,
      maximumRecords: of.maximumMatches + 40,
      expectedRecordCategories: ["club", "competition_season", "participation", "match"],
      estimatedStorageBytes: 450_000,
      coverageRestrictions: [
        ...of.notes,
        "Resolve historical participating clubs separately from current season clubs",
        "Create/resolve 2024-25 competition_season before fixtures",
      ],
      licensingRestrictions: ["OpenFootball public datasets — verify license at import time"],
      requiredWriters: ["club", "competition_season", "participation", "match"],
      requiredQuota: {
        provider: "openfootball",
        sharedGroupHint: "openfootball-default",
        dailyBudgetHint: 100,
      },
    },
  ];

  const totals = steps.reduce(
    (acc, s) => {
      acc.estimatedApiRequests += s.estimatedApiRequests;
      acc.expectedRecords += s.expectedRecords;
      acc.maximumRecords += s.maximumRecords;
      acc.estimatedStorageBytes += s.estimatedStorageBytes;
      return acc;
    },
    {
      estimatedApiRequests: 0,
      expectedRecords: 0,
      maximumRecords: 0,
      estimatedStorageBytes: 0,
    },
  );

  return {
    version: 1,
    scope:
      "Phase 6.1 initial — countries + 7 primary leagues + seasons + clubs + stadiums + OpenFootball PL 2024–25 fixtures",
    steps,
    totals,
    exclusions: [
      "standings",
      "transfers",
      "players",
      "coaches",
      "events",
      "lineups",
      "live odds",
      "media binaries",
    ],
    notes: [
      "Dry-run only — do not execute without owner approval + import preflight.",
      "Standings and transfers are DISABLED until uniqueness migrations/writers are approved.",
      "Do not assume historical participants equal current participants.",
      "Additional API keys may share one quota group — do not assume independent allowances.",
      `Representative historical fixtures: ${of.dataset} (${of.competition} ${of.season}).`,
      `Primary leagues: ${PRIMARY_LEAGUES.map((l) => l.code).join(", ")}.`,
      `Default live-season label hint: ${seasonLabel}; representative competition: ${representative.name}.`,
    ],
  };
}
