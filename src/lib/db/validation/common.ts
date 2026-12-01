import { z } from "zod";

export const uuidSchema = z.string().uuid();

export const cursorPageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().uuid().optional(),
});

export type CursorPageInput = z.infer<typeof cursorPageSchema>;

export const providerLookupSchema = z.object({
  providerCode: z.string().min(1),
  entityKind: z.string().min(1),
  externalId: z.string().min(1),
});

export const ownershipSchema = z.object({
  supabaseUserId: z.string().min(1),
});
