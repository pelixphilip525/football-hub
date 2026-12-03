/**
 * Stable read-model shapes for a later frontend. No route rendering in this phase.
 */
import type { DataAvailability, FieldPresence } from "@/lib/frontend/data-availability";
import { fieldFromValue } from "@/lib/frontend/data-availability";
import type { Coverage } from "./historical";

export type Readiness = "ready" | "ready_with_limitations" | "blocked" | "not_collected";

export type DashboardOverview = {
  competitions: number;
  clubs: number;
  nationalTeams: number;
  matches: number;
  coverage: Coverage;
};

export type CompetitionDirectoryItem = {
  id: string;
  name: string;
  type: string;
  active: boolean;
};

export type MatchCenterItem = {
  id: string;
  kickoffAt: string | null;
  kickoffPrecision: "exact" | "date" | "unknown";
  displayKickoffTime: boolean;
  homeTeamId: string;
  awayTeamId: string;
  regulation: FieldPresence<string>;
  extraTime: FieldPresence<string>;
  shootout: FieldPresence<string>;
};

export function matchCenterItem(input: {
  id: string;
  kickoffAt: string | null;
  kickoffPrecision: "exact" | "date" | "unknown";
  homeTeamId: string;
  awayTeamId: string;
  homeFt: number | null;
  awayFt: number | null;
  homeEt: number | null;
  awayEt: number | null;
  homePen: number | null;
  awayPen: number | null;
}): MatchCenterItem {
  const midnight = input.kickoffPrecision !== "exact" || (input.kickoffAt?.includes("T00:00:00") ?? false);
  return {
    id: input.id,
    kickoffAt: input.kickoffAt,
    kickoffPrecision: input.kickoffPrecision,
    displayKickoffTime: input.kickoffPrecision === "exact" && !midnight,
    homeTeamId: input.homeTeamId,
    awayTeamId: input.awayTeamId,
    regulation: input.homeFt == null || input.awayFt == null
      ? { availability: "unavailable", value: null }
      : { availability: "available", value: `${input.homeFt}-${input.awayFt}` },
    extraTime: input.homeEt == null || input.awayEt == null
      ? { availability: "not_collected", value: null }
      : { availability: "available", value: `${input.homeEt}-${input.awayEt}` },
    shootout: input.homePen == null || input.awayPen == null
      ? { availability: "not_collected", value: null }
      : { availability: "available", value: `${input.homePen}-${input.awayPen}` },
  };
}

export type SearchHit = {
  id: string;
  kind: "competition" | "club" | "national_team" | "player" | "coach" | "stadium";
  label: string;
  availability: DataAvailability;
};

export function boundedSearchLimit(requested: number) {
  if (!Number.isInteger(requested) || requested < 1 || requested > 20) {
    throw new Error("search limit must be an integer from 1 to 20");
  }
  return requested;
}

export function prefixSearchTerm(term: string) {
  const trimmed = term.trim();
  if (trimmed.length < 2 || trimmed.length > 40 || /[%_]/.test(trimmed)) {
    throw new Error("search term must be 2-40 characters without wildcards");
  }
  return trimmed;
}

export const KNOCKOUT_READ_MODEL = {
  stageId: "null where the bulk writer stored no stage",
  roundName: "source text only",
  bracket: "not_collected",
  aggregate: "unavailable when either leg is missing",
  advancement: "unverified unless a final or retained source states it",
} as const;

export const PLAYER_STAT_POLICY = {
  goals: "not_collected",
  assists: "not_collected",
  appearances: "not_collected",
  minutes: "not_collected",
  ratings: "not_collected",
  expectedGoals: "not_collected",
  discipline: "not_collected",
  reason: "Team results do not imply individual participation.",
} as const;

export const COACH_RESULT_POLICY = {
  winPercentage: "unverified",
  reason: "Open appointment end dates are not proof of current employment, and match attribution is not verified.",
} as const;

export function coachAppointmentView(input: { startDate: string | null; endDate: string | null }) {
  return {
    startDate: fieldFromValue(input.startDate, "unavailable"),
    endDate: input.endDate ? fieldFromValue(input.endDate) : { availability: "unverified" as const, value: null },
    verifiedCurrentManager: false,
  };
}

export const FRONTEND_MODULES: Record<string, Readiness> = {
  dashboard: "ready_with_limitations",
  matchCenter: "ready_with_limitations",
  matchDetails: "ready_with_limitations",
  competitionDirectory: "ready",
  leagueStandings: "ready_with_limitations",
  competitionBrackets: "ready_with_limitations",
  clubProfiles: "ready_with_limitations",
  nationalTeamProfiles: "ready_with_limitations",
  playerProfiles: "ready_with_limitations",
  coachProfiles: "ready_with_limitations",
  stadiumProfiles: "ready_with_limitations",
  headToHead: "ready_with_limitations",
  teamComparisons: "ready_with_limitations",
  playerComparisons: "not_collected",
  transfers: "not_collected",
  awards: "not_collected",
  trophies: "not_collected",
  historicalRecords: "ready_with_limitations",
  news: "not_collected",
  calendar: "ready_with_limitations",
  search: "ready_with_limitations",
  favorites: "ready",
  dreamXi: "blocked",
  liveScores: "not_collected",
  matchEvents: "not_collected",
  lineups: "not_collected",
  playerMatchStatistics: "not_collected",
};
