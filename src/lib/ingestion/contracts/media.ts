import { z } from "zod";
import {
  isoDateTimeSchema,
  nullableInt,
  nullableString,
  nullableUuidSchema,
  providerProvenanceSchema,
} from "./_shared";

export const canonicalMediaMetadataSchema = providerProvenanceSchema.extend({
  id: nullableUuidSchema,
  bucketKind: z.string().min(1),
  objectKey: nullableString,
  mediaCategory: z.string().min(1),
  mimeType: nullableString,
  byteSize: nullableInt,
  width: nullableInt,
  height: nullableInt,
  contentHash: nullableString,
  sourceUrl: nullableString,
  license: nullableString,
  attribution: nullableString,
  sourceProvider: nullableString,
  verifiedAt: isoDateTimeSchema,
  entityId: nullableUuidSchema,
  entityKind: nullableString,
  role: nullableString,
});

export type CanonicalMediaMetadata = z.infer<typeof canonicalMediaMetadataSchema>;