import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { teams } from "@/lib/db/schema";
import { cursorPageSchema, uuidSchema } from "@/lib/db/validation/common";
import { buildCursorPage } from "./pagination";
import { findCanonicalByExternalId } from "./external-ids";

export async function findTeamById(id: string) {
  const parsed = uuidSchema.parse(id);
  const db = getDb();
  const rows = await db.select().from(teams).where(eq(teams.id, parsed)).limit(1);
  return rows[0] ?? null;
}

export async function findTeamBySlug(slug: string) {
  const db = getDb();
  const rows = await db.select().from(teams).where(eq(teams.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function findTeamByExternalId(
  providerCode: string,
  externalId: string,
) {
  const mapping = await findCanonicalByExternalId({
    providerCode,
    entityKind: "team",
    externalId,
  });
  if (!mapping) return null;
  const db = getDb();
  const rows = await db
    .select()
    .from(teams)
    .where(eq(teams.entityId, mapping.canonicalEntityId))
    .limit(1);
  return rows[0] ?? null;
}

export async function listTeams(input: unknown & { teamKind?: string }) {
  const page = cursorPageSchema.parse(input);
  const db = getDb();
  const rows = await db
    .select()
    .from(teams)
    .where(
      and(
        eq(teams.isArchived, false),
        input.teamKind ? eq(teams.teamKind, input.teamKind) : undefined,
        page.cursor ? gt(teams.id, page.cursor) : undefined,
      ),
    )
    .orderBy(asc(teams.id))
    .limit(page.limit + 1);
  return buildCursorPage(rows, page.limit);
}

/** Batched slug lookup — one round trip for many slugs. */
export async function findTeamsBySlugs(slugs: string[]) {
  if (slugs.length === 0) return [] as (typeof teams.$inferSelect)[];
  const db = getDb();
  const unique = [...new Set(slugs)];
  return db.select().from(teams).where(inArray(teams.slug, unique)).limit(unique.length);
}

export async function upsertTeam(input: {
  entityId: string;
  teamKind: "club" | "national";
  slug: string;
  name: string;
  shortName?: string | null;
  countryId?: string | null;
  confederationId?: string | null;
  status?: string;
  foundedDate?: string | null;
}): Promise<{ row: typeof teams.$inferSelect; action: "insert" | "update" | "unchanged" }> {
  const db = getDb();
  const entityId = uuidSchema.parse(input.entityId);
  let existing =
    (await db.select().from(teams).where(eq(teams.entityId, entityId)).limit(1))[0] ?? null;
  if (!existing) {
    existing = (await db.select().from(teams).where(eq(teams.slug, input.slug)).limit(1))[0] ?? null;
  }
  const values = {
    entityId,
    teamKind: input.teamKind,
    slug: input.slug,
    name: input.name,
    shortName: input.shortName ?? null,
    countryId: input.countryId ? uuidSchema.parse(input.countryId) : null,
    confederationId: input.confederationId ? uuidSchema.parse(input.confederationId) : null,
    status: input.status ?? "active",
    foundedDate: input.foundedDate ?? null,
  };
  if (existing) {
    const unchanged =
      existing.teamKind === values.teamKind &&
      existing.slug === values.slug &&
      existing.name === values.name &&
      existing.shortName === values.shortName &&
      existing.countryId === values.countryId &&
      existing.confederationId === values.confederationId &&
      existing.status === values.status &&
      existing.foundedDate === values.foundedDate;
    if (unchanged) {
      return { row: existing, action: "unchanged" };
    }
    const updated = await db
      .update(teams)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(teams.id, existing.id))
      .returning();
    return { row: updated[0]!, action: "update" };
  }
  const inserted = await db.insert(teams).values(values).returning();
  return { row: inserted[0]!, action: "insert" };
}
