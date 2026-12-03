/**
 * Read-only historical statistics. Not official standings or live form.
 * League points use regulation scores. Shootout goals are never match goals.
 */
import type { DataAvailability } from "@/lib/frontend/data-availability";

export const CALCULATION_VERSION = "6.4e.1";

export type MatchStatus =
  | "scheduled"
  | "live"
  | "finished"
  | "postponed"
  | "suspended"
  | "abandoned"
  | "cancelled"
  | "awarded";

export type KickoffPrecision = "exact" | "date" | "unknown";

export type HistoricalFixture = {
  id: string;
  status: MatchStatus;
  homeTeamId: string;
  awayTeamId: string;
  kickoffAt: string | null;
  kickoffPrecision: KickoffPrecision;
  competitionSeasonId: string;
  roundName: string | null;
  stageId: string | null;
  homeFt: number | null;
  awayFt: number | null;
  homeEt: number | null;
  awayEt: number | null;
  homePen: number | null;
  awayPen: number | null;
};

export type ResultSemantics = "regulation" | "after_extra_time";

export type Coverage = {
  availability: DataAvailability;
  scope: string;
  eligibleFixtures: number;
  excludedFixtures: number;
  missingEvidence: number;
  source: string;
  dataAsOf: string | null;
  calculatedAt: string;
  calculationVersion: string;
  limitations: string[];
};

export type StandingRow = {
  teamId: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  homePlayed: number;
  homeWins: number;
  homeDraws: number;
  homeLosses: number;
  awayPlayed: number;
  awayWins: number;
  awayDraws: number;
  awayLosses: number;
  coverage: Coverage;
};

const EXCLUDED = new Set<MatchStatus>(["scheduled", "live", "postponed", "suspended", "cancelled", "abandoned"]);

export function eligibility(fixture: HistoricalFixture, semantics: ResultSemantics): { eligible: boolean; reason: string } {
  if (fixture.homeTeamId === fixture.awayTeamId) return { eligible: false, reason: "duplicate_team" };
  if (EXCLUDED.has(fixture.status)) return { eligible: false, reason: fixture.status };
  if (fixture.status !== "finished" && fixture.status !== "awarded") return { eligible: false, reason: "status" };
  if (fixture.status === "awarded" && (fixture.homeFt == null || fixture.awayFt == null)) {
    return { eligible: false, reason: "awarded_without_official_score" };
  }
  const home = semantics === "after_extra_time" ? fixture.homeEt ?? fixture.homeFt : fixture.homeFt;
  const away = semantics === "after_extra_time" ? fixture.awayEt ?? fixture.awayFt : fixture.awayFt;
  if (home == null || away == null) return { eligible: false, reason: "missing_regulation_score" };
  return { eligible: true, reason: "eligible" };
}

export function pair(fixture: HistoricalFixture, semantics: ResultSemantics): { home: number; away: number } | null {
  if (!eligibility(fixture, semantics).eligible) return null;
  if (semantics === "after_extra_time") {
    return { home: fixture.homeEt ?? fixture.homeFt!, away: fixture.awayEt ?? fixture.awayFt! };
  }
  return { home: fixture.homeFt!, away: fixture.awayFt! };
}

export function regulationOutcome(home: number, away: number): "W" | "D" | "L" {
  if (home > away) return "W";
  if (home < away) return "L";
  return "D";
}

function coverage(input: {
  scope: string;
  eligible: number;
  excluded: number;
  missing: number;
  dataAsOf: string | null;
  calculatedAt: string;
  limitations: string[];
  availability?: DataAvailability;
}): Coverage {
  return {
    availability: input.availability ?? (input.eligible > 0 ? "available" : "unavailable"),
    scope: input.scope,
    eligibleFixtures: input.eligible,
    excludedFixtures: input.excluded,
    missingEvidence: input.missing,
    source: "matches.matches + matches.match_scores",
    dataAsOf: input.dataAsOf,
    calculatedAt: input.calculatedAt,
    calculationVersion: CALCULATION_VERSION,
    limitations: input.limitations,
  };
}

function latestKickoff(fixtures: HistoricalFixture[]): string | null {
  const stamps = fixtures.map((fixture) => fixture.kickoffAt).filter((value): value is string => Boolean(value));
  stamps.sort();
  return stamps.at(-1) ?? null;
}

export function deriveLeagueTable(input: {
  fixtures: HistoricalFixture[];
  points?: { win: number; draw: number };
  calculatedAt: string;
  scope: string;
}): { rows: StandingRow[]; official: false; warnings: string[] } {
  const points = input.points ?? { win: 3, draw: 1 };
  const warnings = [
    "not_official_standings",
    "possible_points_deductions_not_applied",
    "competition_specific_tiebreakers_not_applied",
    "shootout_does_not_change_regulation_result",
  ];
  const table = new Map<string, Omit<StandingRow, "coverage">>();
  let eligible = 0;
  let excluded = 0;
  let missing = 0;
  const used: HistoricalFixture[] = [];
  const ensure = (teamId: string) => {
    const existing = table.get(teamId);
    if (existing) return existing;
    const row = {
      teamId, played: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0, points: 0,
      homePlayed: 0, homeWins: 0, homeDraws: 0, homeLosses: 0, awayPlayed: 0, awayWins: 0, awayDraws: 0, awayLosses: 0,
    };
    table.set(teamId, row);
    return row;
  };
  for (const fixture of input.fixtures) {
    const decision = eligibility(fixture, "regulation");
    if (!decision.eligible) {
      excluded += 1;
      if (decision.reason === "missing_regulation_score") missing += 1;
      continue;
    }
    const scores = pair(fixture, "regulation")!;
    eligible += 1;
    used.push(fixture);
    const home = ensure(fixture.homeTeamId);
    const away = ensure(fixture.awayTeamId);
    const outcome = regulationOutcome(scores.home, scores.away);
    home.played += 1;
    away.played += 1;
    home.homePlayed += 1;
    away.awayPlayed += 1;
    home.goalsFor += scores.home;
    home.goalsAgainst += scores.away;
    away.goalsFor += scores.away;
    away.goalsAgainst += scores.home;
    if (outcome === "W") {
      home.wins += 1;
      home.homeWins += 1;
      home.points += points.win;
      away.losses += 1;
      away.awayLosses += 1;
    } else if (outcome === "L") {
      away.wins += 1;
      away.awayWins += 1;
      away.points += points.win;
      home.losses += 1;
      home.homeLosses += 1;
    } else {
      home.draws += 1;
      away.draws += 1;
      home.homeDraws += 1;
      away.awayDraws += 1;
      home.points += points.draw;
      away.points += points.draw;
    }
  }
  const shared = coverage({
    scope: input.scope,
    eligible,
    excluded,
    missing,
    dataAsOf: latestKickoff(used),
    calculatedAt: input.calculatedAt,
    limitations: warnings,
    availability: eligible > 0 ? "unverified" : "unavailable",
  });
  const rows = [...table.values()].map((row) => ({
    ...row,
    goalDifference: row.goalsFor - row.goalsAgainst,
    coverage: shared,
  }));
  rows.sort((left, right) => right.points - left.points || right.goalDifference - left.goalDifference || right.goalsFor - left.goalsFor || left.teamId.localeCompare(right.teamId));
  return { rows, official: false, warnings };
}

export function standingInvariants(rows: StandingRow[], eligibleMatches: number) {
  const played = rows.reduce((sum, row) => sum + row.played, 0);
  const wins = rows.reduce((sum, row) => sum + row.wins, 0);
  const losses = rows.reduce((sum, row) => sum + row.losses, 0);
  const draws = rows.reduce((sum, row) => sum + row.draws, 0);
  const goalsFor = rows.reduce((sum, row) => sum + row.goalsFor, 0);
  const goalsAgainst = rows.reduce((sum, row) => sum + row.goalsAgainst, 0);
  return {
    playedEqualsResults: rows.every((row) => row.played === row.wins + row.draws + row.losses),
    goalDifference: rows.every((row) => row.goalDifference === row.goalsFor - row.goalsAgainst),
    appearances: played === eligibleMatches * 2,
    winsEqualLosses: wins === losses,
    goalsBalance: goalsFor === goalsAgainst,
    drawsEven: draws % 2 === 0,
  };
}

export type TeamSummary = {
  teamId: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  cleanSheets: number;
  failedToScore: number;
  biggestWin: { opponentId: string; goalsFor: number; goalsAgainst: number } | null;
  biggestLoss: { opponentId: string; goalsFor: number; goalsAgainst: number } | null;
  coverage: Coverage;
};

export function teamSummary(input: {
  teamId: string;
  fixtures: HistoricalFixture[];
  side?: "home" | "away" | "all";
  calculatedAt: string;
}): TeamSummary | { coverage: Coverage } {
  const side = input.side ?? "all";
  let excluded = 0;
  let missing = 0;
  const used: HistoricalFixture[] = [];
  const summary: TeamSummary = {
    teamId: input.teamId,
    played: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0,
    cleanSheets: 0, failedToScore: 0, biggestWin: null, biggestLoss: null,
    coverage: coverage({ scope: side, eligible: 0, excluded: 0, missing: 0, dataAsOf: null, calculatedAt: input.calculatedAt, limitations: ["recorded_matches_only"] }),
  };
  for (const fixture of input.fixtures) {
    const involved = fixture.homeTeamId === input.teamId || fixture.awayTeamId === input.teamId;
    if (!involved) continue;
    const isHome = fixture.homeTeamId === input.teamId;
    if (side === "home" && !isHome) continue;
    if (side === "away" && isHome) continue;
    const decision = eligibility(fixture, "regulation");
    if (!decision.eligible) {
      excluded += 1;
      if (decision.reason === "missing_regulation_score") missing += 1;
      continue;
    }
    const scores = pair(fixture, "regulation")!;
    const goalsFor = isHome ? scores.home : scores.away;
    const goalsAgainst = isHome ? scores.away : scores.home;
    const outcome = regulationOutcome(goalsFor, goalsAgainst);
    summary.played += 1;
    summary.goalsFor += goalsFor;
    summary.goalsAgainst += goalsAgainst;
    if (outcome === "W") summary.wins += 1;
    else if (outcome === "L") summary.losses += 1;
    else summary.draws += 1;
    if (goalsAgainst === 0) summary.cleanSheets += 1;
    if (goalsFor === 0) summary.failedToScore += 1;
    const opponentId = isHome ? fixture.awayTeamId : fixture.homeTeamId;
    const margin = goalsFor - goalsAgainst;
    if (margin > 0 && (summary.biggestWin == null || margin > summary.biggestWin.goalsFor - summary.biggestWin.goalsAgainst)) {
      summary.biggestWin = { opponentId, goalsFor, goalsAgainst };
    }
    if (margin < 0 && (summary.biggestLoss == null || margin < summary.biggestLoss.goalsFor - summary.biggestLoss.goalsAgainst)) {
      summary.biggestLoss = { opponentId, goalsFor, goalsAgainst };
    }
    used.push(fixture);
  }
  summary.goalDifference = summary.goalsFor - summary.goalsAgainst;
  summary.coverage = coverage({
    scope: `team:${input.teamId}:${side}`,
    eligible: summary.played,
    excluded,
    missing,
    dataAsOf: latestKickoff(used),
    calculatedAt: input.calculatedAt,
    limitations: ["regulation_result", "not_all_time", "shootout_not_counted"],
    availability: summary.played > 0 ? "available" : "unavailable",
  });
  return summary;
}

export function rate(part: number, whole: number): { availability: DataAvailability; value: number | null } {
  if (whole <= 0) return { availability: "unavailable", value: null };
  return { availability: "available", value: Number((part / whole).toFixed(4)) };
}

function orderKey(fixture: HistoricalFixture): string {
  const stamp = fixture.kickoffAt ?? "";
  const day = fixture.kickoffPrecision === "exact" ? stamp : stamp.slice(0, 10);
  return `${day}|${fixture.kickoffPrecision}|${fixture.id}`;
}

export function recentForm(input: {
  teamId: string;
  fixtures: HistoricalFixture[];
  limit: 5 | 10;
  side?: "home" | "away" | "all";
  calculatedAt: string;
}) {
  const ranked = input.fixtures
    .filter((fixture) => fixture.homeTeamId === input.teamId || fixture.awayTeamId === input.teamId)
    .filter((fixture) => eligibility(fixture, "regulation").eligible)
    .filter((fixture) => {
      if (input.side === "home") return fixture.homeTeamId === input.teamId;
      if (input.side === "away") return fixture.awayTeamId === input.teamId;
      return true;
    })
    .sort((left, right) => orderKey(right).localeCompare(orderKey(left)));
  const sameDay = ranked.some((fixture, index) => {
    const previous = ranked[index - 1];
    return previous && fixture.kickoffPrecision !== "exact" && previous.kickoffPrecision !== "exact" && fixture.kickoffAt?.slice(0, 10) === previous.kickoffAt?.slice(0, 10);
  });
  const matches = ranked.slice(0, input.limit).map((fixture) => {
    const scores = pair(fixture, "regulation")!;
    const isHome = fixture.homeTeamId === input.teamId;
    const goalsFor = isHome ? scores.home : scores.away;
    const goalsAgainst = isHome ? scores.away : scores.home;
    return {
      id: fixture.id,
      result: regulationOutcome(goalsFor, goalsAgainst),
      shootout: fixture.homePen != null,
      advancement: "unavailable" as const,
    };
  });
  return {
    matches,
    sameDayOrderUnverified: sameDay,
    coverage: coverage({
      scope: `form:${input.limit}`,
      eligible: ranked.length,
      excluded: input.fixtures.length - ranked.length,
      missing: 0,
      dataAsOf: latestKickoff(ranked),
      calculatedAt: input.calculatedAt,
      limitations: [
        "regulation_result",
        "shootout_does_not_change_form",
        "scheduled_matches_excluded",
        sameDay ? "same_day_order_unverified" : "order_by_kickoff_then_id",
      ],
    }),
  };
}

export function headToHead(input: { teamA: string; teamB: string; fixtures: HistoricalFixture[]; calculatedAt: string }) {
  if (input.teamA === input.teamB) {
    return { meetings: [], coverage: coverage({ scope: "head_to_head", eligible: 0, excluded: 0, missing: 0, dataAsOf: null, calculatedAt: input.calculatedAt, limitations: ["same_team"], availability: "unavailable" }) };
  }
  const meetings = input.fixtures.filter((fixture) => {
    const pairIds = [fixture.homeTeamId, fixture.awayTeamId].sort().join("|");
    return pairIds === [input.teamA, input.teamB].sort().join("|") && eligibility(fixture, "regulation").eligible;
  }).sort((left, right) => orderKey(left).localeCompare(orderKey(right)));
  let aWins = 0;
  let bWins = 0;
  let draws = 0;
  let aGoals = 0;
  let bGoals = 0;
  for (const fixture of meetings) {
    const scores = pair(fixture, "regulation")!;
    const aHome = fixture.homeTeamId === input.teamA;
    const a = aHome ? scores.home : scores.away;
    const b = aHome ? scores.away : scores.home;
    aGoals += a;
    bGoals += b;
    const outcome = regulationOutcome(a, b);
    if (outcome === "W") aWins += 1;
    else if (outcome === "L") bWins += 1;
    else draws += 1;
  }
  return {
    meetings: meetings.map((fixture) => fixture.id),
    teamAWins: aWins,
    teamBWins: bWins,
    draws,
    teamAGoals: aGoals,
    teamBGoals: bGoals,
    firstMeetingId: meetings[0]?.id ?? null,
    latestMeetingId: meetings.at(-1)?.id ?? null,
    label: "available historical meetings",
    coverage: coverage({
      scope: "head_to_head",
      eligible: meetings.length,
      excluded: input.fixtures.length - meetings.length,
      missing: 0,
      dataAsOf: latestKickoff(meetings),
      calculatedAt: input.calculatedAt,
      limitations: ["not_all_time", "regulation_result"],
      availability: meetings.length > 0 ? "available" : "unavailable",
    }),
  };
}

export function recordedStreak(input: { teamId: string; fixtures: HistoricalFixture[]; kind: "wins" | "unbeaten" | "losses" | "scoring" | "clean_sheets" }) {
  const ordered = input.fixtures
    .filter((fixture) => (fixture.homeTeamId === input.teamId || fixture.awayTeamId === input.teamId) && eligibility(fixture, "regulation").eligible)
    .sort((left, right) => orderKey(right).localeCompare(orderKey(left)));
  let length = 0;
  for (const fixture of ordered) {
    const scores = pair(fixture, "regulation")!;
    const isHome = fixture.homeTeamId === input.teamId;
    const goalsFor = isHome ? scores.home : scores.away;
    const goalsAgainst = isHome ? scores.away : scores.home;
    const outcome = regulationOutcome(goalsFor, goalsAgainst);
    const ok = input.kind === "wins" ? outcome === "W"
      : input.kind === "losses" ? outcome === "L"
        : input.kind === "unbeaten" ? outcome !== "L"
          : input.kind === "scoring" ? goalsFor > 0
            : goalsAgainst === 0;
    if (!ok) break;
    length += 1;
  }
  return {
    length,
    label: "current recorded streak",
    realWorldCurrent: "unverified" as const,
    bridgedMissingFixtures: false,
  };
}

export function seasonRates(summary: TeamSummary) {
  return {
    winPercentage: rate(summary.wins, summary.played),
    goalsPerMatch: rate(summary.goalsFor, summary.played),
    pointsPerMatch: summary.played > 0
      ? { availability: "available" as const, value: Number((((summary.wins * 3) + summary.draws) / summary.played).toFixed(4)) }
      : { availability: "unavailable" as const, value: null },
    played: summary.played,
  };
}

export function cacheKey(parts: Array<string | null | undefined>) {
  return ["fh", CALCULATION_VERSION, ...parts.map((part) => part ?? "none")].join(":");
}

export function jsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_key, item) => typeof item === "bigint" ? item.toString() : item)) as T;
}

export function assertReadOnlyQuery(sql: string) {
  if (/\b(insert|update|delete|drop|alter|truncate|create|grant|revoke)\b/i.test(sql)) {
    throw new Error("audit query is not read-only");
  }
}
