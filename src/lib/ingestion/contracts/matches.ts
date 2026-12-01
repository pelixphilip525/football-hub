import { z } from "zod";
import {
  isoDateTimeSchema,
  nullableBoolean,
  nullableInt,
  nullableString,
  nullableUuidSchema,
  providerProvenanceSchema,
} from "./_shared";

export const matchStatusSchema = z.enum([
  "scheduled",
  "live",
  "halftime",
  "finished",
  "postponed",
  "cancelled",
  "abandoned",
  "awarded",
  "suspended",
]);

export const canonicalMatchSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  competitionSeasonId: nullableUuidSchema,
  competitionSeasonExternalId: nullableString,
  seasonLabel: nullableString,
  stageId: nullableUuidSchema,
  stageExternalId: nullableString,
  homeTeamId: nullableUuidSchema,
  homeTeamExternalId: nullableString,
  awayTeamId: nullableUuidSchema,
  awayTeamExternalId: nullableString,
  stadiumId: nullableUuidSchema,
  stadiumExternalId: nullableString,
  status: matchStatusSchema,
  kickoffAt: isoDateTimeSchema,
  kickoffPrecision: nullableString,
  matchday: nullableInt,
  roundName: nullableString,
  isNeutralVenue: nullableBoolean,
  attendance: nullableInt,
  homeScoreFt: nullableInt,
  awayScoreFt: nullableInt,
  homeScoreHt: nullableInt,
  awayScoreHt: nullableInt,
  homeScoreEt: nullableInt,
  awayScoreEt: nullableInt,
  homeScorePen: nullableInt,
  awayScorePen: nullableInt,
  winnerTeamExternalId: nullableString,
});

export type CanonicalMatch = z.infer<typeof canonicalMatchSchema>;

export const matchPeriodSchema = z.enum([
  "first_half",
  "second_half",
  "extra_time",
  "penalties",
]);

export const canonicalMatchPeriodSchema = providerProvenanceSchema.extend({
  matchId: nullableUuidSchema,
  matchExternalId: nullableString,
  period: matchPeriodSchema,
  homeScore: nullableInt,
  awayScore: nullableInt,
  startedAt: isoDateTimeSchema,
  endedAt: isoDateTimeSchema,
});

export type CanonicalMatchPeriod = z.infer<typeof canonicalMatchPeriodSchema>;

export const canonicalMatchEventSchema = providerProvenanceSchema.extend({
  matchId: nullableUuidSchema,
  matchExternalId: nullableString,
  eventKey: z.string().min(1),
  sequence: z.number().int(),
  eventType: z.string().min(1),
  period: nullableString,
  minute: nullableInt,
  extraMinute: nullableInt,
  teamId: nullableUuidSchema,
  teamExternalId: nullableString,
  playerId: nullableUuidSchema,
  playerExternalId: nullableString,
  secondaryPlayerId: nullableUuidSchema,
  secondaryPlayerExternalId: nullableString,
  payload: z.record(z.string(), z.unknown()).nullable().optional(),
});

export type CanonicalMatchEvent = z.infer<typeof canonicalMatchEventSchema>;

export const canonicalLineupPlayerSchema = z.object({
  playerId: nullableUuidSchema,
  playerExternalId: nullableString,
  isStarter: z.boolean(),
  shirtNumber: nullableInt,
  positionCode: nullableString,
  gridX: nullableInt,
  gridY: nullableInt,
  sortOrder: nullableInt,
});

export const canonicalLineupSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  matchId: nullableUuidSchema,
  matchExternalId: nullableString,
  teamId: nullableUuidSchema,
  teamExternalId: nullableString,
  formation: nullableString,
  isConfirmed: nullableBoolean,
  isPredicted: nullableBoolean,
  coachId: nullableUuidSchema,
  coachExternalId: nullableString,
  players: z.array(canonicalLineupPlayerSchema).default([]),
});

export type CanonicalLineup = z.infer<typeof canonicalLineupSchema>;
export type CanonicalLineupPlayer = z.infer<typeof canonicalLineupPlayerSchema>;

export const canonicalMatchOfficialSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  matchId: nullableUuidSchema,
  matchExternalId: nullableString,
  role: z.string().min(1),
  name: z.string().min(1),
  countryId: nullableUuidSchema,
  countryIso2: nullableString,
});

export type CanonicalMatchOfficial = z.infer<typeof canonicalMatchOfficialSchema>;