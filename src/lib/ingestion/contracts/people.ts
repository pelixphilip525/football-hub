import { z } from "zod";
import {
  isoDateSchema,
  nullableInt,
  nullableString,
  nullableUuidSchema,
  providerProvenanceSchema,
} from "./_shared";

export const canonicalPlayerSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  entityId: nullableUuidSchema,
  slug: nullableString,
  fullName: z.string().min(1),
  displayName: z.string().min(1),
  dateOfBirth: isoDateSchema,
  placeOfBirth: nullableString,
  heightCm: nullableInt,
  weightKg: nullableInt,
  preferredFoot: nullableString,
  status: nullableString,
  nationalityIso2: z.array(z.string().length(2)).optional(),
  primaryPositionCode: nullableString,
});

export type CanonicalPlayer = z.infer<typeof canonicalPlayerSchema>;

export const canonicalCoachSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  entityId: nullableUuidSchema,
  slug: nullableString,
  fullName: z.string().min(1),
  displayName: z.string().min(1),
  dateOfBirth: isoDateSchema,
  status: nullableString,
  nationalityIso2: z.array(z.string().length(2)).optional(),
});

export type CanonicalCoach = z.infer<typeof canonicalCoachSchema>;

export const membershipKindSchema = z.enum(["player", "coach"]);

export const canonicalMembershipSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  memberKind: membershipKindSchema,
  playerId: nullableUuidSchema,
  playerExternalId: nullableString,
  coachId: nullableUuidSchema,
  coachExternalId: nullableString,
  teamId: nullableUuidSchema,
  teamExternalId: nullableString,
  competitionSeasonId: nullableUuidSchema,
  competitionSeasonExternalId: nullableString,
  shirtNumber: nullableInt,
  role: nullableString,
  startDate: isoDateSchema,
  endDate: isoDateSchema,
});

export type CanonicalMembership = z.infer<typeof canonicalMembershipSchema>;

export const canonicalSquadPlayerSchema = z.object({
  playerExternalId: z.string().min(1),
  playerId: nullableUuidSchema,
  shirtNumber: nullableInt,
  positionCode: nullableString,
  role: nullableString,
});

export const canonicalSquadSchema = providerProvenanceSchema.extend({
  teamId: nullableUuidSchema,
  teamExternalId: nullableString,
  competitionSeasonId: nullableUuidSchema,
  competitionSeasonExternalId: nullableString,
  players: z.array(canonicalSquadPlayerSchema).default([]),
});

export type CanonicalSquad = z.infer<typeof canonicalSquadSchema>;