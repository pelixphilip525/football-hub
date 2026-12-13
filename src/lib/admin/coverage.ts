export type CoverageState = "complete" | "partial" | "unknown_expected" | "empty" | "unsupported";

export function classifyCoverage(input: { stored: number | null; expected: number | null; unsupported?: boolean }) {
  if (input.unsupported) return { state: "unsupported" as const, stored: null, missing: null, percent: null };
  if (input.stored == null) return { state: "unknown_expected" as const, stored: null, missing: null, percent: null };
  if (input.expected == null) {
    return { state: input.stored === 0 ? "empty" as const : "unknown_expected" as const, stored: input.stored, missing: null, percent: null };
  }
  if (input.expected < 0 || input.stored > input.expected) return { state: "unknown_expected" as const, stored: input.stored, missing: null, percent: null };
  const missing = input.expected - input.stored;
  const percent = input.expected === 0 ? null : Math.floor((input.stored / input.expected) * 100);
  if (input.stored === 0) return { state: "empty" as const, stored: 0, missing, percent };
  if (missing === 0) return { state: "complete" as const, stored: input.stored, missing: 0, percent: 100 };
  return { state: "partial" as const, stored: input.stored, missing, percent };
}

export function coverageFilters(query: Record<string, string | undefined>) {
  const competition = query.competition && /^[a-z0-9-]{1,80}$/.test(query.competition) ? query.competition : null;
  const country = query.country && /^[a-z]{2}$/i.test(query.country) ? query.country.toUpperCase() : null;
  const season = query.season && /^[0-9]{4}([-/][0-9]{2,4})?$/.test(query.season) ? query.season : null;
  const entity = ["club", "national", "player", "coach", "stadium", "competition"].includes(query.entity ?? "") ? query.entity! : null;
  const dataset = query.dataset && /^[a-z_]{1,40}$/.test(query.dataset) ? query.dataset : null;
  return { competition, country, season, entity, dataset };
}

export type CoverageRow = {
  id: string;
  label: string;
  state: CoverageState;
  stored: number | null;
  missing: number | null;
  percent: number | null;
  collection: string;
  job: string | null;
};

export function coverageRows(input: {
  countries: number | null;
  regions: number | null;
  competitions: number | null;
  seasons: number | null;
  clubs: number | null;
  nations: number | null;
  nationsWithCountry: number | null;
  players: number | null;
  coaches: number | null;
  stadiums: number | null;
  matches: number | null;
  currentMatches: number | null;
  live: number | null;
  finished: number | null;
  finishedScored: number | null;
  events: number | null;
  lineups: number | null;
  standings: number | null;
  playerStats: number | null;
  coachStats: number | null;
  transfers: number | null;
  awards: number | null;
  trophies: number | null;
  milestones: number | null;
  rivalries: number | null;
  media: number | null;
  newsTable: boolean;
  newsCount?: number | null;
}): CoverageRow[] {
  const field = (id: string, label: string, stored: number | null, expected: number | null, collection: string, job: string | null, unsupported = false): CoverageRow => {
    const item = classifyCoverage({ stored, expected, unsupported });
    return { id, label, ...item, collection, job };
  };
  const nations = input.nations;
  return [
    field("countries", "Countries", input.countries, null, "Stored countries. A world total is unknown.", null),
    field("regions", "Regions", input.regions, null, "Stored regions. An expected total is unknown.", null),
    field("competitions", "Competitions", input.competitions, null, "Stored competitions. Expected world totals are unknown.", "current_season_fixtures"),
    field("seasons", "Seasons", input.seasons, null, "Stored season labels. Expected totals are unknown.", "current_season_fixtures"),
    field("clubs", "Clubs", input.clubs, null, "Stored clubs. Expected world totals are unknown.", "squads"),
    field("national_teams", "National teams", nations, null, "Stored national teams. Expected totals are unknown.", "squads"),
    field("players", "Players", input.players, null, "Stored players. Expected totals are unknown.", null),
    field("coaches", "Coaches", input.coaches, null, "Stored coaches. Expected totals are unknown.", null),
    field("stadiums", "Stadiums", input.stadiums, null, "Stored stadiums only. Expected totals are unknown.", null),
    field("matches", "Historical and current-season matches", input.matches, null, "Stored fixtures. A complete historical universe is not known.", "historical"),
    field("current_matches", "Current-season matches", input.currentMatches, null, "Rows linked to a season marked current. This is not a full fixture list.", "current_season_fixtures"),
    field("live", "Live scores", input.live, null, "No live collector is running.", "live_scores"),
    field("standings", "Official standings", input.standings, null, input.standings && input.standings > 0 ? "Stored official tables. A calculated table is not official." : "The standings table is empty. Calculated tables are not official.", "standings"),
    field("events", "Match events", input.events, null, "Collection is not authorized.", "events"),
    field("lineups", "Lineups", input.lineups, null, "Collection is not authorized.", "lineups"),
    field("player_statistics", "Player statistics", input.playerStats, null, "The player statistic table is empty.", "statistics"),
    field("coach_statistics", "Coach statistics", input.coachStats, null, "The coach statistic table is empty.", "statistics"),
    field("transfers", "Transfers", input.transfers, null, "The transfer collector stays dry-run.", "transfers"),
    field("news", "News", input.newsTable ? input.newsCount ?? 0 : null, null, input.newsTable ? "Storage is available. The collector is disabled." : "No article table exists.", "news", !input.newsTable),
    field("legends", "Legends and historical records", input.milestones, null, "No collector has stored milestones.", "historical"),
    field("awards", "Awards and trophies", input.awards == null || input.trophies == null ? null : input.awards + input.trophies, null, "No award or trophy rows are stored.", null),
    field("rivalries", "Rivalries", input.rivalries, null, "No verified rivalry designation is stored.", null),
    field("nations_country", "National teams with a country", input.nationsWithCountry, nations, "A stored national team should reference a country.", null),
    field("finished_scores", "Finished matches with regulation scores", input.finishedScored, input.finished, "The denominator is stored finished matches.", "match_results"),
    field("media", "Football media", input.media, null, "Stored assets. Eligible-entity totals are not fully known.", "media"),
  ];
}
