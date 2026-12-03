/**
 * Read-model preparation for international tournaments.
 * Derived standings are not official. Missing fields stay uncollected.
 */
import type { DataAvailability, FieldPresence } from "@/lib/frontend/data-availability";
import { fieldFromValue } from "@/lib/frontend/data-availability";
import { assessTournamentScores } from "./tournament-scores";

export type TournamentFixture = {
  id: string;
  edition: string;
  stage: string;
  group: string | null;
  roundName: string | null;
  homeTeamId: string;
  awayTeamId: string;
  kickoffAt: string | null;
  kickoffPrecision: "exact" | "date" | "unknown";
  homeScoreFt: number | null;
  awayScoreFt: number | null;
  homeScoreEt: number | null;
  awayScoreEt: number | null;
  homeScorePen: number | null;
  awayScorePen: number | null;
  neutral: boolean | null;
};

export type GroupRow = {
  teamId: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  rankAvailability: DataAvailability;
};

export function normalizeTournamentFixture(input: TournamentFixture): {
  ok: boolean;
  reason: string | null;
  fixture: TournamentFixture | null;
} {
  if (!input.homeTeamId || !input.awayTeamId || input.homeTeamId === input.awayTeamId) {
    return { ok: false, reason: "team_identity", fixture: null };
  }
  if (!input.edition) return { ok: false, reason: "edition", fixture: null };
  if (input.neutral !== true && input.neutral !== null && input.neutral !== false) {
    return { ok: false, reason: "neutral_flag", fixture: null };
  }
  const assessed = assessTournamentScores({
    stage: input.stage === "group" ? "group" : "knockout",
    scores: {
      homeFt: input.homeScoreFt,
      awayFt: input.awayScoreFt,
      homeEt: input.homeScoreEt,
      awayEt: input.awayScoreEt,
      homePen: input.homeScorePen,
      awayPen: input.awayScorePen,
    },
  });
  if (!assessed.ok) return { ok: false, reason: assessed.reason, fixture: null };
  return {
    ok: true,
    reason: null,
    fixture: { ...input, neutral: input.neutral === true ? true : input.neutral },
  };
}

export function deriveGroupTable(fixtures: TournamentFixture[], group: string): {
  rows: GroupRow[];
  basis: "regulation_time_only";
  official: false;
  tiebreak: "not_applied";
  limitation: string;
} {
  const table = new Map<string, GroupRow>();
  const ensure = (teamId: string) => {
    const existing = table.get(teamId);
    if (existing) return existing;
    const row: GroupRow = {
      teamId, played: 0, wins: 0, draws: 0, losses: 0,
      goalsFor: 0, goalsAgainst: 0, goalDifference: 0, points: 0,
      rankAvailability: "unverified",
    };
    table.set(teamId, row);
    return row;
  };
  for (const fixture of fixtures) {
    if (fixture.group !== group || fixture.stage !== "group") continue;
    if (fixture.homeScoreFt == null || fixture.awayScoreFt == null) continue;
    const home = ensure(fixture.homeTeamId);
    const away = ensure(fixture.awayTeamId);
    home.played += 1;
    away.played += 1;
    home.goalsFor += fixture.homeScoreFt;
    home.goalsAgainst += fixture.awayScoreFt;
    away.goalsFor += fixture.awayScoreFt;
    away.goalsAgainst += fixture.homeScoreFt;
    if (fixture.homeScoreFt > fixture.awayScoreFt) {
      home.wins += 1;
      home.points += 3;
      away.losses += 1;
    } else if (fixture.homeScoreFt < fixture.awayScoreFt) {
      away.wins += 1;
      away.points += 3;
      home.losses += 1;
    } else {
      home.draws += 1;
      away.draws += 1;
      home.points += 1;
      away.points += 1;
    }
  }
  for (const row of table.values()) row.goalDifference = row.goalsFor - row.goalsAgainst;
  const rows = [...table.values()].sort((a, b) =>
    b.points - a.points || b.goalDifference - a.goalDifference || b.goalsFor - a.goalsFor || a.teamId.localeCompare(b.teamId),
  );
  return {
    rows,
    basis: "regulation_time_only",
    official: false,
    tiebreak: "not_applied",
    limitation: "Points, goal difference and goals for order the derived table. Head-to-head and competition-specific tiebreakers are not applied, so equal rows are not an official ranking.",
  };
}

export type BracketSlot = {
  stage: string;
  matchId: string;
  availability: DataAvailability;
  advancesTo: null;
  /** Present only when the stored scores decide a winner. This is not a provider field. */
  validatedWinnerTeamId: string | null;
};

const STAGE_ORDER = ["round_of_16", "quarterfinal", "semifinal", "third_place", "final"];

export function knockoutBracket(fixtures: TournamentFixture[]): {
  slots: BracketSlot[];
  progression: "not_inferred";
} {
  const slots = fixtures
    .filter((fixture) => STAGE_ORDER.includes(fixture.stage))
    .sort((a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage))
    .map((fixture) => {
      const assessed = assessTournamentScores({
        stage: "knockout",
        scores: {
          homeFt: fixture.homeScoreFt,
          awayFt: fixture.awayScoreFt,
          homeEt: fixture.homeScoreEt,
          awayEt: fixture.awayScoreEt,
          homePen: fixture.homeScorePen,
          awayPen: fixture.awayScorePen,
        },
      });
      const winner = assessed.ok && assessed.winnerSide === "home"
        ? fixture.homeTeamId
        : assessed.ok && assessed.winnerSide === "away"
          ? fixture.awayTeamId
          : null;
      return {
        stage: fixture.stage,
        matchId: fixture.id,
        availability: "available" as const,
        advancesTo: null,
        validatedWinnerTeamId: winner,
      };
    });
  return { slots, progression: "not_inferred" };
}

export type NationalTeamCard = {
  id: FieldPresence<string>;
  displayName: FieldPresence<string>;
  fifaCode: FieldPresence<string>;
  associationName: FieldPresence<string>;
  squad: FieldPresence<never>;
  trophies: FieldPresence<never>;
  ranking: FieldPresence<never>;
};

export function nationalTeamCard(input: {
  id?: string | null;
  displayName?: string | null;
  fifaCode?: string | null;
  associationName?: string | null;
}): NationalTeamCard {
  return {
    id: fieldFromValue(input.id),
    displayName: fieldFromValue(input.displayName),
    fifaCode: fieldFromValue(input.fifaCode, "unverified"),
    associationName: fieldFromValue(input.associationName, "unverified"),
    squad: { availability: "not_collected", value: null },
    trophies: { availability: "not_collected", value: null },
    ranking: { availability: "not_collected", value: null },
  };
}
