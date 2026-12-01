/**
 * Phase 6 dry-run import planner — does not execute requests or writes.
 */

export type PlannedImportStep = {
  id: string;
  provider: "api_football" | "football_data" | "openfootball" | "wikidata";
  operation: string;
  competition?: string;
  season?: string;
  dependencies: string[];
  estimatedApiRequests: number;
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
    estimatedStorageBytes: number;
  };
  notes: string[];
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

export function buildPhase6InitialImportPlan(input?: {
  seasonLabel?: string;
  representativeCompetitionCode?: string;
}): ImportPlan {
  const seasonLabel = input?.seasonLabel ?? "current_or_latest_permitted";
  const representative =
    PRIMARY_LEAGUES.find((l) => l.code === (input?.representativeCompetitionCode ?? "PL")) ??
    PRIMARY_LEAGUES[0]!;

  const steps: PlannedImportStep[] = [
    {
      id: "countries_scope",
      provider: "wikidata",
      operation: "country_identity_bootstrap",
      dependencies: [],
      estimatedApiRequests: 1,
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
      dependencies: ["countries_scope"],
      estimatedApiRequests: 1,
      expectedRecordCategories: ["country"],
      estimatedStorageBytes: 30_000,
      coverageRestrictions: ["Map into approved ISO2 set; do not expand regions"],
      licensingRestrictions: ["API-Football ToS — no republish of raw feeds"],
      requiredWriters: ["country"],
      requiredQuota: {
        provider: "api_football",
        sharedGroupHint: "api_football-shared",
        dailyBudgetHint: 20,
      },
    },
    {
      id: "competitions_primary",
      provider: "football_data",
      operation: "competitions",
      dependencies: ["countries_scope"],
      estimatedApiRequests: 1,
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
      dependencies: ["af_countries", "competitions_primary"],
      estimatedApiRequests: 7,
      expectedRecordCategories: ["competition", "competition_season"],
      estimatedStorageBytes: 80_000,
      coverageRestrictions: [
        "Free plan: do not assume historical season filters (last/next may be plan-restricted)",
        "Prefer current/most recent permitted season only",
      ],
      licensingRestrictions: ["API-Football ToS"],
      requiredWriters: ["competition", "competition_season"],
      requiredQuota: {
        provider: "api_football",
        sharedGroupHint: "api_football-shared",
        dailyBudgetHint: 20,
      },
    },
    {
      id: "teams_clubs",
      provider: "football_data",
      operation: "teams_for_competition",
      competition: "primary_seven",
      season: seasonLabel,
      dependencies: ["competitions_primary"],
      estimatedApiRequests: 6,
      expectedRecordCategories: ["club", "team", "competition_participant"],
      estimatedStorageBytes: 400_000,
      coverageRestrictions: ["Participating clubs only; include Saudi via AF if FD missing"],
      licensingRestrictions: ["Football-Data.org"],
      requiredWriters: ["club", "team", "competition_participant"],
      requiredQuota: {
        provider: "football_data",
        sharedGroupHint: "football_data-shared",
        dailyBudgetHint: 10,
      },
    },
    {
      id: "stadiums_wikidata",
      provider: "wikidata",
      operation: "stadium_identity_for_clubs",
      dependencies: ["teams_clubs"],
      estimatedApiRequests: 2,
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
      id: "openfootball_history_optional",
      provider: "openfootball",
      operation: "dataset_fixtures_results",
      competition: representative.name,
      season: seasonLabel,
      dependencies: ["teams_clubs"],
      estimatedApiRequests: 2,
      expectedRecordCategories: ["match"],
      estimatedStorageBytes: 250_000,
      coverageRestrictions: [
        "Prefer OpenFootball for historical results where kickoff may be missing",
        "Missing kickoff must not unsafe-merge distinct fixtures",
      ],
      licensingRestrictions: ["OpenFootball public datasets"],
      requiredWriters: ["match"],
      requiredQuota: {
        provider: "openfootball",
        sharedGroupHint: "openfootball-default",
        dailyBudgetHint: 100,
      },
    },
    {
      id: "representative_fixtures",
      provider: "api_football",
      operation: "fixtures_by_date_or_league_current",
      competition: representative.name,
      season: seasonLabel,
      dependencies: ["teams_clubs", "af_leagues_fill"],
      estimatedApiRequests: 3,
      expectedRecordCategories: ["match"],
      estimatedStorageBytes: 300_000,
      coverageRestrictions: [
        "One representative competition-season fixture dataset only",
        "Use date queries if season last/next blocked on free plan",
      ],
      licensingRestrictions: ["API-Football ToS"],
      requiredWriters: ["match"],
      requiredQuota: {
        provider: "api_football",
        sharedGroupHint: "api_football-shared",
        dailyBudgetHint: 20,
      },
    },
  ];

  const totals = steps.reduce(
    (acc, s) => {
      acc.estimatedApiRequests += s.estimatedApiRequests;
      acc.estimatedStorageBytes += s.estimatedStorageBytes;
      return acc;
    },
    { estimatedApiRequests: 0, estimatedStorageBytes: 0 },
  );

  return {
    version: 1,
    scope: "Phase 6.1 initial — countries + 7 primary leagues + clubs + stadiums + one fixture set",
    steps,
    totals,
    notes: [
      "Dry-run only — do not execute without owner approval + import preflight.",
      "Standings and transfers are DISABLED until uniqueness migrations/writers are approved.",
      "StatsBomb / Wikimedia advanced paths are not mandatory for first import.",
      "Additional API keys may share one quota group — do not assume independent allowances.",
      `Representative fixture competition default: ${representative.name}.`,
    ],
  };
}
