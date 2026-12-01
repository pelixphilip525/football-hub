import { asc, eq, gt, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { countries, regions } from "@/lib/db/schema";
import { cursorPageSchema, uuidSchema } from "@/lib/db/validation/common";
import { buildCursorPage } from "./pagination";

/** Batched ISO2 lookup — one round trip. */
export async function findCountriesByIso2List(iso2List: string[]) {
  if (iso2List.length === 0) return [] as (typeof countries.$inferSelect)[];
  const db = getDb();
  const unique = [...new Set(iso2List.map((c) => c.toUpperCase()))];
  return db.select().from(countries).where(inArray(countries.iso2, unique)).limit(unique.length);
}

export async function findCountryById(id: string) {
  const parsed = uuidSchema.parse(id);
  const db = getDb();
  const rows = await db.select().from(countries).where(eq(countries.id, parsed)).limit(1);
  return rows[0] ?? null;
}

export async function findCountryByIso2(iso2: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(countries)
    .where(eq(countries.iso2, iso2.toUpperCase()))
    .limit(1);
  return rows[0] ?? null;
}

export async function listCountries(input: unknown) {
  const page = cursorPageSchema.parse(input);
  const db = getDb();
  const rows = await db
    .select()
    .from(countries)
    .where(page.cursor ? gt(countries.id, page.cursor) : undefined)
    .orderBy(asc(countries.id))
    .limit(page.limit + 1);
  return buildCursorPage(rows, page.limit);
}

export async function upsertCountryByIso2(input: {
  iso2: string;
  name: string;
  iso3?: string | null;
  regionId?: string | null;
  confederationId?: string | null;
}) {
  const db = getDb();
  const existing = await findCountryByIso2(input.iso2);
  if (existing) {
    const updated = await db
      .update(countries)
      .set({
        name: input.name,
        iso3: input.iso3 ?? existing.iso3,
        regionId: input.regionId ?? existing.regionId,
        confederationId: input.confederationId ?? existing.confederationId,
        updatedAt: new Date(),
      })
      .where(eq(countries.id, existing.id))
      .returning();
    return updated[0]!;
  }
  const inserted = await db
    .insert(countries)
    .values({
      iso2: input.iso2.toUpperCase(),
      iso3: input.iso3 ?? null,
      name: input.name,
      regionId: input.regionId ?? null,
      confederationId: input.confederationId ?? null,
    })
    .returning();
  return inserted[0]!;
}

export async function upsertRegionByCode(input: { code: string; name: string }) {
  const db = getDb();
  const code = input.code.trim();
  const existing = await db.select().from(regions).where(eq(regions.code, code)).limit(1);
  if (existing[0]) {
    if (existing[0].name === input.name) {
      return { row: existing[0], action: "unchanged" as const };
    }
    const updated = await db
      .update(regions)
      .set({ name: input.name, updatedAt: new Date() })
      .where(eq(regions.id, existing[0].id))
      .returning();
    return { row: updated[0]!, action: "update" as const };
  }
  const inserted = await db.insert(regions).values({ code, name: input.name }).returning();
  return { row: inserted[0]!, action: "insert" as const };
}
