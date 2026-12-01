import { z } from "zod";
import type { ProviderCode } from "@/types/canonical";

const PROVIDER_CODES = [
  "api_football",
  "football_data",
  "wikidata",
  "wikimedia_commons",
  "openfootball",
  "statsbomb",
  "rss",
  "manual",
] as const satisfies readonly ProviderCode[];

export const providerCodeSchema = z.enum(PROVIDER_CODES);

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
  .nullable()
  .optional();

export const isoDateTimeSchema = z.string().datetime({ offset: true }).nullable().optional();

export const nullableUuidSchema = z.string().uuid().nullable().optional();

export const providerProvenanceSchema = z.object({
  providerCode: providerCodeSchema.optional(),
  externalId: z.string().nullable().optional(),
  observedAt: isoDateTimeSchema,
});

export type ProviderProvenance = z.infer<typeof providerProvenanceSchema>;

export const nullableString = z.string().nullable().optional();
export const nullableInt = z.number().int().nullable().optional();
export const nullableNumber = z.number().nullable().optional();
export const nullableBoolean = z.boolean().nullable().optional();