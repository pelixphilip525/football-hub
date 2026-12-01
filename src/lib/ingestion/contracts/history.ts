import { z } from "zod";
import {
  isoDateSchema,
  nullableBoolean,
  nullableInt,
  nullableNumber,
  nullableString,
  nullableUuidSchema,
  providerProvenanceSchema,
} from "./_shared";

export const canonicalTransferSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  playerId: nullableUuidSchema,
  playerExternalId: nullableString,
  fromTeamId: nullableUuidSchema,
  fromTeamExternalId: nullableString,
  toTeamId: nullableUuidSchema,
  toTeamExternalId: nullableString,
  transferType: z.string().min(1),
  announcedDate: isoDateSchema,
  effectiveDate: isoDateSchema,
  feeAmount: nullableNumber,
  feeCurrency: nullableString,
  feeUndisclosed: nullableBoolean,
  confidence: nullableString,
  sourceRef: nullableString,
});

export type CanonicalTransfer = z.infer<typeof canonicalTransferSchema>;

export const canonicalTrophySchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  slug: nullableString,
  name: z.string().min(1),
  competitionId: nullableUuidSchema,
  competitionExternalId: nullableString,
});

export type CanonicalTrophy = z.infer<typeof canonicalTrophySchema>;

export const canonicalAwardSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  slug: nullableString,
  name: z.string().min(1),
  awardScope: z.string().min(1),
  competitionSeasonId: nullableUuidSchema,
  competitionSeasonExternalId: nullableString,
  playerId: nullableUuidSchema,
  playerExternalId: nullableString,
  teamId: nullableUuidSchema,
  teamExternalId: nullableString,
  year: nullableInt,
  sourceRef: nullableString,
});

export type CanonicalAward = z.infer<typeof canonicalAwardSchema>;

export const canonicalChampionSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  competitionSeasonId: nullableUuidSchema,
  competitionSeasonExternalId: nullableString,
  teamId: nullableUuidSchema,
  teamExternalId: nullableString,
  sourceRef: nullableString,
});

export type CanonicalChampion = z.infer<typeof canonicalChampionSchema>;

export const canonicalHistoricalRecordSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  entityKind: z.string().min(1),
  entityId: nullableUuidSchema,
  entityExternalId: nullableString,
  title: z.string().min(1),
  occurredOn: isoDateSchema,
  description: nullableString,
  sourceRef: nullableString,
  confidence: nullableString,
});

export type CanonicalHistoricalRecord = z.infer<typeof canonicalHistoricalRecordSchema>;