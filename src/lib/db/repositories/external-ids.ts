import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { dataConflicts, externalEntityIds } from "@/lib/db/schema";
import { providerLookupSchema, uuidSchema } from "@/lib/db/validation/common";

export async function findCanonicalByExternalId(input: unknown) {
  const parsed = providerLookupSchema.parse(input);
  const db = getDb();
  const rows = await db
    .select()
    .from(externalEntityIds)
    .where(
      and(
        eq(externalEntityIds.providerCode, parsed.providerCode),
        eq(externalEntityIds.entityKind, parsed.entityKind),
        eq(externalEntityIds.externalId, parsed.externalId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function listExternalIdsForEntity(canonicalEntityId: string) {
  const parsed = uuidSchema.parse(canonicalEntityId);
  const db = getDb();
  return db
    .select()
    .from(externalEntityIds)
    .where(eq(externalEntityIds.canonicalEntityId, parsed))
    .limit(100);
}

export type ExternalIdUpsertResult =
  | { status: "created" | "unchanged"; row: typeof externalEntityIds.$inferSelect }
  | {
      status: "conflicting_mapping";
      row: typeof externalEntityIds.$inferSelect;
      conflictId: string;
      existingCanonicalEntityId: string;
      attemptedCanonicalEntityId: string;
    };

/**
 * Conditional upsert by provider unique key.
 * Remap attempts write data_conflicts and return a typed conflict result (no silent remap).
 */
export async function upsertExternalEntityId(input: {
  providerCode: string;
  entityKind: string;
  externalId: string;
  canonicalEntityId: string;
  confidence?: string;
}): Promise<ExternalIdUpsertResult> {
  const existing = await findCanonicalByExternalId(input);
  const db = getDb();
  if (existing) {
    if (existing.canonicalEntityId === input.canonicalEntityId) {
      return { status: "unchanged", row: existing };
    }
    const conflictRows = await db
      .insert(dataConflicts)
      .values({
        entityKind: input.entityKind,
        canonicalEntityId: existing.canonicalEntityId,
        fieldName: "external_entity_id",
        status: "open",
        leftProvider: input.providerCode,
        rightProvider: input.providerCode,
        leftValue: {
          externalId: input.externalId,
          canonicalEntityId: existing.canonicalEntityId,
        },
        rightValue: {
          externalId: input.externalId,
          canonicalEntityId: input.canonicalEntityId,
        },
        resolution: "review_required_no_auto_remap",
      })
      .returning();
    return {
      status: "conflicting_mapping",
      row: existing,
      conflictId: conflictRows[0]!.id,
      existingCanonicalEntityId: existing.canonicalEntityId,
      attemptedCanonicalEntityId: input.canonicalEntityId,
    };
  }
  const inserted = await db
    .insert(externalEntityIds)
    .values({
      providerCode: input.providerCode,
      entityKind: input.entityKind,
      externalId: input.externalId,
      canonicalEntityId: uuidSchema.parse(input.canonicalEntityId),
      confidence: input.confidence ?? "high",
    })
    .returning();
  return { status: "created", row: inserted[0]! };
}
