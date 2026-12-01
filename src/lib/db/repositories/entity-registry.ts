import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { entityRegistry } from "@/lib/db/schema";
import { uuidSchema } from "@/lib/db/validation/common";

export async function findEntityById(id: string) {
  const parsed = uuidSchema.parse(id);
  const db = getDb();
  const rows = await db
    .select()
    .from(entityRegistry)
    .where(eq(entityRegistry.id, parsed))
    .limit(1);
  return rows[0] ?? null;
}

export async function findEntityByCanonicalKey(canonicalKey: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(entityRegistry)
    .where(eq(entityRegistry.canonicalKey, canonicalKey))
    .limit(1);
  return rows[0] ?? null;
}

/** Batched canonical-key lookup — one round trip. */
export async function findEntitiesByCanonicalKeys(canonicalKeys: string[]) {
  if (canonicalKeys.length === 0) return [] as (typeof entityRegistry.$inferSelect)[];
  const unique = [...new Set(canonicalKeys)];
  const db = getDb();
  return db
    .select()
    .from(entityRegistry)
    .where(inArray(entityRegistry.canonicalKey, unique))
    .limit(unique.length);
}

export async function upsertEntityRegistryByCanonicalKey(input: {
  entityKind: string;
  canonicalKey: string;
  slug?: string | null;
  displayName?: string | null;
  status?: string;
  metadata?: Record<string, unknown> | null;
}): Promise<{ row: typeof entityRegistry.$inferSelect; action: "insert" | "update" | "unchanged" }> {
  const existing = await findEntityByCanonicalKey(input.canonicalKey);
  if (existing) {
    const nextDisplay = input.displayName ?? existing.displayName;
    const nextSlug = input.slug ?? existing.slug;
    const metadataChanged =
      input.metadata != null &&
      JSON.stringify(input.metadata) !== JSON.stringify(existing.metadata ?? null);
    const changed =
      nextDisplay !== existing.displayName ||
      nextSlug !== existing.slug ||
      (input.status != null && input.status !== existing.status) ||
      metadataChanged;
    if (!changed) {
      return { row: existing, action: "unchanged" };
    }
    const db = getDb();
    const updated = await db
      .update(entityRegistry)
      .set({
        displayName: nextDisplay,
        slug: nextSlug,
        status: input.status ?? existing.status,
        metadata: input.metadata ?? existing.metadata,
        updatedAt: new Date(),
      })
      .where(eq(entityRegistry.id, existing.id))
      .returning();
    return { row: updated[0]!, action: "update" };
  }
  const inserted = await createEntityRegistryRow(input);
  return { row: inserted, action: "insert" };
}

export async function createEntityRegistryRow(input: {
  id?: string;
  entityKind: string;
  canonicalKey: string;
  slug?: string | null;
  displayName?: string | null;
  status?: string;
  metadata?: Record<string, unknown> | null;
}) {
  const db = getDb();
  const existing = await findEntityByCanonicalKey(input.canonicalKey);
  if (existing) return existing;
  const inserted = await db
    .insert(entityRegistry)
    .values({
      id: input.id,
      entityKind: input.entityKind,
      canonicalKey: input.canonicalKey,
      slug: input.slug ?? null,
      displayName: input.displayName ?? null,
      status: input.status ?? "active",
      metadata: input.metadata ?? null,
    })
    .returning();
  return inserted[0]!;
}

export async function listEntitiesByKind(entityKind: string, limit = 100) {
  const db = getDb();
  return db
    .select()
    .from(entityRegistry)
    .where(and(eq(entityRegistry.entityKind, entityKind), eq(entityRegistry.status, "active")))
    .limit(limit);
}
