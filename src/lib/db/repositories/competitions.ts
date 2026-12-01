import { and, asc, eq, gt } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  competitionParticipants,
  competitionSeasons,
  competitions,
  externalEntityIds,
  seasons,
} from "@/lib/db/schema";
import { cursorPageSchema, uuidSchema } from "@/lib/db/validation/common";
import { buildCursorPage } from "./pagination";

export async function findCompetitionByExternalId(
  providerCode: string,
  externalId: string,
) {
  const db = getDb();
  const mapped = await db
    .select()
    .from(externalEntityIds)
    .where(
      and(
        eq(externalEntityIds.providerCode, providerCode),
        eq(externalEntityIds.entityKind, "competition"),
        eq(externalEntityIds.externalId, externalId),
      ),
    )
    .limit(1);
  const row = mapped[0];
  if (!row) return null;
  const comps = await db
    .select()
    .from(competitions)
    .where(eq(competitions.entityId, row.canonicalEntityId))
    .limit(1);
  return comps[0] ?? null;
}

export async function findCompetitionById(id: string) {
  const parsed = uuidSchema.parse(id);
  const db = getDb();
  const rows = await db.select().from(competitions).where(eq(competitions.id, parsed)).limit(1);
  return rows[0] ?? null;
}

export async function findCompetitionBySlug(slug: string) {
  const db = getDb();
  const rows = await db.select().from(competitions).where(eq(competitions.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function listCompetitions(input: unknown) {
  const page = cursorPageSchema.parse(input);
  const db = getDb();
  const rows = await db
    .select()
    .from(competitions)
    .where(
      and(
        eq(competitions.isArchived, false),
        page.cursor ? gt(competitions.id, page.cursor) : undefined,
      ),
    )
    .orderBy(asc(competitions.id))
    .limit(page.limit + 1);
  return buildCursorPage(rows, page.limit);
}

export async function findSeasonById(id: string) {
  const parsed = uuidSchema.parse(id);
  const db = getDb();
  const rows = await db.select().from(seasons).where(eq(seasons.id, parsed)).limit(1);
  return rows[0] ?? null;
}

export async function findCompetitionSeason(competitionId: string, seasonId: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(competitionSeasons)
    .where(
      and(
        eq(competitionSeasons.competitionId, uuidSchema.parse(competitionId)),
        eq(competitionSeasons.seasonId, uuidSchema.parse(seasonId)),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function findSeasonByLabel(label: string) {
  const db = getDb();
  const rows = await db.select().from(seasons).where(eq(seasons.label, label)).limit(1);
  return rows[0] ?? null;
}

export async function upsertSeasonByLabel(input: {
  label: string;
  startYear: number;
  endYear: number;
}): Promise<{ row: typeof seasons.$inferSelect; action: "insert" | "update" | "unchanged" }> {
  const db = getDb();
  const existing = await findSeasonByLabel(input.label);
  if (existing) {
    const same =
      existing.startYear === input.startYear && existing.endYear === input.endYear;
    if (same) {
      return { row: existing, action: "unchanged" };
    }
    const updated = await db
      .update(seasons)
      .set({
        startYear: input.startYear,
        endYear: input.endYear,
        updatedAt: new Date(),
      })
      .where(eq(seasons.id, existing.id))
      .returning();
    return { row: updated[0]!, action: "update" };
  }
  const inserted = await db
    .insert(seasons)
    .values({
      label: input.label,
      startYear: input.startYear,
      endYear: input.endYear,
    })
    .returning();
  return { row: inserted[0]!, action: "insert" };
}

export async function upsertCompetition(input: {
  entityId: string;
  slug: string;
  name: string;
  competitionType: string;
  shortName?: string | null;
  format?: string | null;
  countryId?: string | null;
  confederationId?: string | null;
  gender?: string | null;
  tier?: number | null;
  isFeatured?: boolean;
}): Promise<{ row: typeof competitions.$inferSelect; action: "insert" | "update" | "unchanged" }> {
  const db = getDb();
  const entityId = uuidSchema.parse(input.entityId);
  let existing =
    (
      await db.select().from(competitions).where(eq(competitions.entityId, entityId)).limit(1)
    )[0] ?? null;
  if (!existing) {
    existing =
      (await db.select().from(competitions).where(eq(competitions.slug, input.slug)).limit(1))[0] ??
      null;
  }
  const values = {
    entityId,
    slug: input.slug,
    name: input.name,
    competitionType: input.competitionType,
    shortName: input.shortName ?? null,
    format: input.format ?? null,
    countryId: input.countryId ? uuidSchema.parse(input.countryId) : null,
    confederationId: input.confederationId ? uuidSchema.parse(input.confederationId) : null,
    gender: input.gender ?? "male",
    tier: input.tier ?? null,
    isFeatured: input.isFeatured ?? false,
  };
  if (existing) {
    const unchanged =
      existing.slug === values.slug &&
      existing.name === values.name &&
      existing.competitionType === values.competitionType &&
      existing.shortName === values.shortName &&
      existing.format === values.format &&
      existing.countryId === values.countryId &&
      existing.confederationId === values.confederationId &&
      existing.gender === values.gender &&
      existing.tier === values.tier &&
      existing.isFeatured === values.isFeatured;
    if (unchanged) {
      return { row: existing, action: "unchanged" };
    }
    const updated = await db
      .update(competitions)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(competitions.id, existing.id))
      .returning();
    return { row: updated[0]!, action: "update" };
  }
  const inserted = await db.insert(competitions).values(values).returning();
  return { row: inserted[0]!, action: "insert" };
}

export async function upsertCompetitionSeason(input: {
  competitionId: string;
  seasonId: string;
  name?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  isCurrent?: boolean;
  rulesJson?: Record<string, unknown> | null;
}): Promise<{
  row: typeof competitionSeasons.$inferSelect;
  action: "insert" | "update" | "unchanged";
}> {
  const db = getDb();
  const competitionId = uuidSchema.parse(input.competitionId);
  const seasonId = uuidSchema.parse(input.seasonId);
  const existing = await findCompetitionSeason(competitionId, seasonId);
  const values = {
    competitionId,
    seasonId,
    name: input.name ?? null,
    startDate: input.startDate ?? null,
    endDate: input.endDate ?? null,
    isCurrent: input.isCurrent ?? false,
    rulesJson: input.rulesJson ?? null,
  };
  if (existing) {
    const unchanged =
      existing.name === values.name &&
      existing.startDate === values.startDate &&
      existing.endDate === values.endDate &&
      existing.isCurrent === values.isCurrent &&
      JSON.stringify(existing.rulesJson ?? null) === JSON.stringify(values.rulesJson);
    if (unchanged) {
      return { row: existing, action: "unchanged" };
    }
    const updated = await db
      .update(competitionSeasons)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(competitionSeasons.id, existing.id))
      .returning();
    return { row: updated[0]!, action: "update" };
  }
  const inserted = await db.insert(competitionSeasons).values(values).returning();
  return { row: inserted[0]!, action: "insert" };
}

export async function upsertCompetitionParticipant(input: {
  competitionSeasonId: string;
  teamId: string;
  groupId?: string | null;
  seed?: number | null;
  status?: string;
}): Promise<{
  row: typeof competitionParticipants.$inferSelect;
  action: "insert" | "update" | "unchanged";
}> {
  const db = getDb();
  const competitionSeasonId = uuidSchema.parse(input.competitionSeasonId);
  const teamId = uuidSchema.parse(input.teamId);
  const rows = await db
    .select()
    .from(competitionParticipants)
    .where(
      and(
        eq(competitionParticipants.competitionSeasonId, competitionSeasonId),
        eq(competitionParticipants.teamId, teamId),
      ),
    )
    .limit(1);
  const existing = rows[0];
  const values = {
    competitionSeasonId,
    teamId,
    groupId: input.groupId ? uuidSchema.parse(input.groupId) : null,
    seed: input.seed ?? null,
    status: input.status ?? "active",
  };
  if (existing) {
    const unchanged =
      existing.groupId === values.groupId &&
      existing.seed === values.seed &&
      existing.status === values.status;
    if (unchanged) {
      return { row: existing, action: "unchanged" };
    }
    const updated = await db
      .update(competitionParticipants)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(competitionParticipants.id, existing.id))
      .returning();
    return { row: updated[0]!, action: "update" };
  }
  const inserted = await db.insert(competitionParticipants).values(values).returning();
  return { row: inserted[0]!, action: "insert" };
}
