import { z } from "zod";
import {
  isoDateSchema,
  nullableInt,
  nullableNumber,
  nullableString,
  nullableUuidSchema,
  providerProvenanceSchema,
} from "./_shared";

export const teamKindSchema = z.enum(["club", "national"]);

export const canonicalTeamSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  entityId: nullableUuidSchema,
  teamKind: teamKindSchema,
  slug: z.string().min(1),
  name: z.string().min(1),
  shortName: nullableString,
  countryId: nullableUuidSchema,
  countryIso2: nullableString,
  confederationId: nullableUuidSchema,
  status: nullableString,
  foundedDate: isoDateSchema,
  /** Club profile fields (ignored for national teams). */
  city: nullableString,
  websiteUrl: nullableString,
  venueStadiumId: nullableUuidSchema,
});

export type CanonicalTeam = z.infer<typeof canonicalTeamSchema>;
export type CanonicalClub = CanonicalTeam;
export type CanonicalNationalTeam = CanonicalTeam;

export const canonicalStadiumSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  entityId: nullableUuidSchema,
  slug: z.string().min(1),
  name: z.string().min(1),
  city: nullableString,
  countryId: nullableUuidSchema,
  countryIso2: nullableString,
  capacity: nullableInt,
  openedDate: isoDateSchema,
  latitude: nullableNumber,
  longitude: nullableNumber,
});

export type CanonicalStadium = z.infer<typeof canonicalStadiumSchema>;