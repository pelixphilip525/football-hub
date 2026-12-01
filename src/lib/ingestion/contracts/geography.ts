import { z } from "zod";
import {
  nullableString,
  nullableUuidSchema,
  providerProvenanceSchema,
} from "./_shared";

export const canonicalCountrySchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  iso2: z.string().length(2),
  iso3: nullableString,
  name: z.string().min(1),
  officialName: nullableString,
  regionId: nullableUuidSchema,
  confederationId: nullableUuidSchema,
});

export type CanonicalCountry = z.infer<typeof canonicalCountrySchema>;

export const canonicalRegionSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  code: z.string().min(1),
  name: z.string().min(1),
});

export type CanonicalRegion = z.infer<typeof canonicalRegionSchema>;