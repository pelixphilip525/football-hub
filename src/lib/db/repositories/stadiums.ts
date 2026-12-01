import { and, asc, eq, gt } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { stadiums } from "@/lib/db/schema";
import { cursorPageSchema, uuidSchema } from "@/lib/db/validation/common";
import { buildCursorPage } from "./pagination";

export async function findStadiumById(id: string) {
  const parsed = uuidSchema.parse(id);
  const db = getDb();
  const rows = await db.select().from(stadiums).where(eq(stadiums.id, parsed)).limit(1);
  return rows[0] ?? null;
}

export async function findStadiumBySlug(slug: string) {
  const db = getDb();
  const rows = await db.select().from(stadiums).where(eq(stadiums.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function listStadiums(input: unknown) {
  const page = cursorPageSchema.parse(input);
  const db = getDb();
  const rows = await db
    .select()
    .from(stadiums)
    .where(
      and(
        eq(stadiums.isArchived, false),
        page.cursor ? gt(stadiums.id, page.cursor) : undefined,
      ),
    )
    .orderBy(asc(stadiums.id))
    .limit(page.limit + 1);
  return buildCursorPage(rows, page.limit);
}

export async function upsertStadium(input: {
  entityId: string;
  slug: string;
  name: string;
  city?: string | null;
  countryId?: string | null;
  capacity?: number | null;
  openedDate?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}): Promise<{ row: typeof stadiums.$inferSelect; action: "insert" | "update" | "unchanged" }> {
  const db = getDb();
  const entityId = uuidSchema.parse(input.entityId);
  let existing =
    (await db.select().from(stadiums).where(eq(stadiums.entityId, entityId)).limit(1))[0] ?? null;
  if (!existing) {
    existing =
      (await db.select().from(stadiums).where(eq(stadiums.slug, input.slug)).limit(1))[0] ?? null;
  }
  const values = {
    entityId,
    slug: input.slug,
    name: input.name,
    city: input.city ?? null,
    countryId: input.countryId ? uuidSchema.parse(input.countryId) : null,
    capacity: input.capacity ?? null,
    openedDate: input.openedDate ?? null,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
  };
  if (existing) {
    const unchanged =
      existing.slug === values.slug &&
      existing.name === values.name &&
      existing.city === values.city &&
      existing.countryId === values.countryId &&
      existing.capacity === values.capacity &&
      existing.openedDate === values.openedDate &&
      existing.latitude === values.latitude &&
      existing.longitude === values.longitude;
    if (unchanged) {
      return { row: existing, action: "unchanged" };
    }
    const updated = await db
      .update(stadiums)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(stadiums.id, existing.id))
      .returning();
    return { row: updated[0]!, action: "update" };
  }
  const inserted = await db.insert(stadiums).values(values).returning();
  return { row: inserted[0]!, action: "insert" };
}
