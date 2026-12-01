import { z } from "zod";
import {
  nullableBoolean,
  nullableInt,
  nullableNumber,
  nullableString,
  nullableUuidSchema,
  providerProvenanceSchema,
} from "./_shared";

export const canonicalTeamMatchStatsSchema = providerProvenanceSchema.extend({
  matchId: nullableUuidSchema,
  matchExternalId: nullableString,
  teamId: nullableUuidSchema,
  teamExternalId: nullableString,
  possessionPct: nullableNumber,
  shots: nullableInt,
  shotsOnTarget: nullableInt,
  passes: nullableInt,
  passAccuracyPct: nullableNumber,
  corners: nullableInt,
  fouls: nullableInt,
  yellowCards: nullableInt,
  redCards: nullableInt,
  offsides: nullableInt,
  expectedGoals: nullableNumber,
  sourceKind: nullableString,
});

export type CanonicalTeamMatchStats = z.infer<typeof canonicalTeamMatchStatsSchema>;

export const canonicalPlayerMatchStatsSchema = providerProvenanceSchema.extend({
  matchId: nullableUuidSchema,
  matchExternalId: nullableString,
  playerId: nullableUuidSchema,
  playerExternalId: nullableString,
  teamId: nullableUuidSchema,
  teamExternalId: nullableString,
  minutesPlayed: nullableInt,
  started: nullableBoolean,
  goals: nullableInt,
  assists: nullableInt,
  shots: nullableInt,
  shotsOnTarget: nullableInt,
  passes: nullableInt,
  passAccuracyPct: nullableNumber,
  tackles: nullableInt,
  interceptions: nullableInt,
  saves: nullableInt,
  yellowCards: nullableInt,
  redCards: nullableInt,
  rating: nullableNumber,
  expectedGoals: nullableNumber,
  sourceKind: nullableString,
});

export type CanonicalPlayerMatchStats = z.infer<typeof canonicalPlayerMatchStatsSchema>;

export const canonicalPlayerSeasonStatsSchema = providerProvenanceSchema.extend({
  competitionSeasonId: nullableUuidSchema,
  competitionSeasonExternalId: nullableString,
  playerId: nullableUuidSchema,
  playerExternalId: nullableString,
  teamId: nullableUuidSchema,
  teamExternalId: nullableString,
  appearances: nullableInt,
  starts: nullableInt,
  minutesPlayed: nullableInt,
  goals: nullableInt,
  assists: nullableInt,
  shots: nullableInt,
  shotsOnTarget: nullableInt,
  yellowCards: nullableInt,
  redCards: nullableInt,
  cleanSheets: nullableInt,
  expectedGoals: nullableNumber,
  sourceKind: nullableString,
});

export type CanonicalPlayerSeasonStats = z.infer<typeof canonicalPlayerSeasonStatsSchema>;

export const canonicalTeamSeasonStatsSchema = providerProvenanceSchema.extend({
  competitionSeasonId: nullableUuidSchema,
  competitionSeasonExternalId: nullableString,
  teamId: nullableUuidSchema,
  teamExternalId: nullableString,
  matchesPlayed: nullableInt,
  wins: nullableInt,
  draws: nullableInt,
  losses: nullableInt,
  goalsFor: nullableInt,
  goalsAgainst: nullableInt,
  cleanSheets: nullableInt,
  sourceKind: nullableString,
});

export type CanonicalTeamSeasonStats = z.infer<typeof canonicalTeamSeasonStatsSchema>;

export const canonicalStandingRowSchema = z.object({
  teamId: nullableUuidSchema,
  teamExternalId: nullableString,
  rank: nullableInt,
  played: nullableInt,
  won: nullableInt,
  drawn: nullableInt,
  lost: nullableInt,
  goalsFor: nullableInt,
  goalsAgainst: nullableInt,
  goalDifference: nullableInt,
  points: nullableInt,
  pointsDeduction: nullableInt,
  form: nullableString,
});

export const canonicalStandingsSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  competitionSeasonId: nullableUuidSchema,
  competitionSeasonExternalId: nullableString,
  stageId: nullableUuidSchema,
  stageExternalId: nullableString,
  scope: nullableString,
  name: nullableString,
  rows: z.array(canonicalStandingRowSchema).default([]),
});

export type CanonicalStandings = z.infer<typeof canonicalStandingsSchema>;
export type CanonicalStandingRow = z.infer<typeof canonicalStandingRowSchema>;