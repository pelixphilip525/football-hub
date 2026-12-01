import { z } from "zod";
import {
  isoDateSchema,
  nullableBoolean,
  nullableInt,
  nullableString,
  nullableUuidSchema,
  providerProvenanceSchema,
} from "./_shared";

export const canonicalCompetitionSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  entityId: nullableUuidSchema,
  slug: z.string().min(1),
  name: z.string().min(1),
  shortName: nullableString,
  competitionType: z.string().min(1),
  format: nullableString,
  countryId: nullableUuidSchema,
  countryIso2: nullableString,
  confederationId: nullableUuidSchema,
  gender: nullableString,
  tier: nullableInt,
  isFeatured: nullableBoolean,
});

export type CanonicalCompetition = z.infer<typeof canonicalCompetitionSchema>;

export const canonicalCompetitionSeasonSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  competitionId: nullableUuidSchema,
  competitionExternalId: nullableString,
  seasonId: nullableUuidSchema,
  seasonLabel: nullableString,
  startYear: nullableInt,
  endYear: nullableInt,
  name: nullableString,
  startDate: isoDateSchema,
  endDate: isoDateSchema,
  isCurrent: nullableBoolean,
  rulesJson: z.record(z.string(), z.unknown()).nullable().optional(),
});

export type CanonicalCompetitionSeason = z.infer<typeof canonicalCompetitionSeasonSchema>;

export const canonicalCompetitionStageSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  competitionSeasonId: nullableUuidSchema,
  competitionSeasonExternalId: nullableString,
  code: z.string().min(1),
  name: z.string().min(1),
  stageType: z.string().min(1),
  sortOrder: nullableInt,
});

export type CanonicalCompetitionStage = z.infer<typeof canonicalCompetitionStageSchema>;