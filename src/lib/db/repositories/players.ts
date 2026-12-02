import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  playerNationalities,
  playerPositions,
  playerSeasonMemberships,
  players,
} from "@/lib/db/schema";
import { cursorPageSchema, uuidSchema } from "@/lib/db/validation/common";
import { buildCursorPage } from "./pagination";
import { findCanonicalByExternalId } from "./external-ids";

export async function findPlayerById(id: string) {
  const parsed = uuidSchema.parse(id);
  const db = getDb();
  const rows = await db.select().from(players).where(eq(players.id, parsed)).limit(1);
  return rows[0] ?? null;
}

export async function findPlayerBySlug(slug: string) {
  const db = getDb();
  const rows = await db.select().from(players).where(eq(players.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function findPlayerByEntityId(entityId: string) {
  const parsed = uuidSchema.parse(entityId);
  const db = getDb();
  const rows = await db.select().from(players).where(eq(players.entityId, parsed)).limit(1);
  return rows[0] ?? null;
}

export async function findPlayerByExternalId(providerCode: string, externalId: string) {
  const mapping = await findCanonicalByExternalId({
    providerCode,
    entityKind: "player",
    externalId,
  });
  if (!mapping) return null;
  return findPlayerByEntityId(mapping.canonicalEntityId);
}

export async function listPlayers(input: unknown) {
  const page = cursorPageSchema.parse(input);
  const db = getDb();
  const rows = await db
    .select()
    .from(players)
    .where(
      and(
        eq(players.isArchived, false),
        page.cursor ? gt(players.id, page.cursor) : undefined,
      ),
    )
    .orderBy(asc(players.id))
    .limit(page.limit + 1);
  return buildCursorPage(rows, page.limit);
}

/** Current club membership = open-ended temporal row (end_date IS NULL). */
export async function getCurrentPlayerMemberships(playerId: string) {
  const parsed = uuidSchema.parse(playerId);
  const db = getDb();
  return db
    .select()
    .from(playerSeasonMemberships)
    .where(
      and(
        eq(playerSeasonMemberships.playerId, parsed),
        isNull(playerSeasonMemberships.endDate),
      ),
    )
    .orderBy(desc(playerSeasonMemberships.startDate));
}

export async function listPlayerCareerHistory(playerId: string) {
  const parsed = uuidSchema.parse(playerId);
  const db = getDb();
  return db
    .select()
    .from(playerSeasonMemberships)
    .where(eq(playerSeasonMemberships.playerId, parsed))
    .orderBy(desc(playerSeasonMemberships.startDate))
    .limit(200);
}

export async function listPlayerNationalities(playerId: string) {
  const parsed = uuidSchema.parse(playerId);
  const db = getDb();
  return db
    .select()
    .from(playerNationalities)
    .where(eq(playerNationalities.playerId, parsed));
}

export async function upsertPlayer(input: {
  entityId: string;
  slug: string;
  fullName: string;
  displayName: string;
  dateOfBirth?: string | null;
  placeOfBirth?: string | null;
  heightCm?: number | null;
  weightKg?: number | null;
  preferredFoot?: string | null;
  status?: string;
}): Promise<{ row: typeof players.$inferSelect; action: "insert" | "update" | "unchanged" }> {
  const db = getDb();
  const entityId = uuidSchema.parse(input.entityId);
  let existing =
    (await db.select().from(players).where(eq(players.entityId, entityId)).limit(1))[0] ??
    null;
  if (!existing) {
    existing =
      (await db.select().from(players).where(eq(players.slug, input.slug)).limit(1))[0] ?? null;
  }

  const values = {
    entityId,
    slug: input.slug,
    fullName: input.fullName,
    displayName: input.displayName,
    dateOfBirth: input.dateOfBirth ?? null,
    placeOfBirth: input.placeOfBirth ?? null,
    heightCm: input.heightCm ?? null,
    weightKg: input.weightKg ?? null,
    preferredFoot: input.preferredFoot ?? null,
    status: input.status ?? "active",
  };

  if (existing) {
    const unchanged =
      existing.slug === values.slug &&
      existing.fullName === values.fullName &&
      existing.displayName === values.displayName &&
      (existing.dateOfBirth ?? null) === (values.dateOfBirth ?? null) &&
      (existing.placeOfBirth ?? null) === (values.placeOfBirth ?? null) &&
      (existing.heightCm ?? null) === (values.heightCm ?? null) &&
      (existing.weightKg ?? null) === (values.weightKg ?? null) &&
      (existing.preferredFoot ?? null) === (values.preferredFoot ?? null) &&
      existing.status === values.status;
    if (unchanged) return { row: existing, action: "unchanged" };

    // Never overwrite reliable non-null with null
    const [row] = await db
      .update(players)
      .set({
        slug: values.slug,
        fullName: values.fullName,
        displayName: values.displayName,
        dateOfBirth: values.dateOfBirth ?? existing.dateOfBirth,
        placeOfBirth: values.placeOfBirth ?? existing.placeOfBirth,
        heightCm: values.heightCm ?? existing.heightCm,
        weightKg: values.weightKg ?? existing.weightKg,
        preferredFoot: values.preferredFoot ?? existing.preferredFoot,
        status: values.status,
        updatedAt: new Date(),
      })
      .where(eq(players.id, existing.id))
      .returning();
    return { row: row!, action: "update" };
  }

  const [row] = await db.insert(players).values(values).returning();
  return { row: row!, action: "insert" };
}

export async function upsertPlayerNationality(input: {
  playerId: string;
  countryId: string;
  isPrimary?: boolean;
}): Promise<{ action: "insert" | "unchanged" }> {
  const db = getDb();
  const playerId = uuidSchema.parse(input.playerId);
  const countryId = uuidSchema.parse(input.countryId);
  const existing = await db
    .select()
    .from(playerNationalities)
    .where(
      and(
        eq(playerNationalities.playerId, playerId),
        eq(playerNationalities.countryId, countryId),
      ),
    )
    .limit(1);
  if (existing[0]) {
    if (input.isPrimary === true && !existing[0].isPrimary) {
      await db
        .update(playerNationalities)
        .set({ isPrimary: true })
        .where(
          and(
            eq(playerNationalities.playerId, playerId),
            eq(playerNationalities.countryId, countryId),
          ),
        );
      return { action: "unchanged" };
    }
    return { action: "unchanged" };
  }
  await db.insert(playerNationalities).values({
    playerId,
    countryId,
    isPrimary: input.isPrimary ?? false,
  });
  return { action: "insert" };
}

export async function upsertPlayerPosition(input: {
  playerId: string;
  positionCode: string;
  isPrimary?: boolean;
}): Promise<{ action: "insert" | "unchanged" }> {
  const db = getDb();
  const playerId = uuidSchema.parse(input.playerId);
  const existing = await db
    .select()
    .from(playerPositions)
    .where(
      and(
        eq(playerPositions.playerId, playerId),
        eq(playerPositions.positionCode, input.positionCode),
      ),
    )
    .limit(1);
  if (existing[0]) return { action: "unchanged" };
  await db.insert(playerPositions).values({
    playerId,
    positionCode: input.positionCode,
    isPrimary: input.isPrimary ?? false,
  });
  return { action: "insert" };
}

/**
 * Season-aware membership upsert. Does not close other open memberships unless
 * endDate is supplied for this row. Never attaches membership without startDate.
 */
export async function upsertPlayerSeasonMembership(input: {
  playerId: string;
  teamId: string;
  competitionSeasonId?: string | null;
  shirtNumber?: number | null;
  role?: string | null;
  startDate: string;
  endDate?: string | null;
}): Promise<{
  row: typeof playerSeasonMemberships.$inferSelect;
  action: "insert" | "update" | "unchanged";
}> {
  const db = getDb();
  const playerId = uuidSchema.parse(input.playerId);
  const teamId = uuidSchema.parse(input.teamId);
  const competitionSeasonId = input.competitionSeasonId
    ? uuidSchema.parse(input.competitionSeasonId)
    : null;

  // Prefer exact match on player+team+season+start
  const existing = await db
    .select()
    .from(playerSeasonMemberships)
    .where(
      and(
        eq(playerSeasonMemberships.playerId, playerId),
        eq(playerSeasonMemberships.teamId, teamId),
        eq(playerSeasonMemberships.startDate, input.startDate),
        competitionSeasonId
          ? eq(playerSeasonMemberships.competitionSeasonId, competitionSeasonId)
          : sql`${playerSeasonMemberships.competitionSeasonId} is null`,
      ),
    )
    .limit(1);

  const values = {
    playerId,
    teamId,
    competitionSeasonId,
    shirtNumber: input.shirtNumber ?? null,
    role: input.role ?? "player",
    startDate: input.startDate,
    endDate: input.endDate ?? null,
  };

  if (existing[0]) {
    const row = existing[0];
    const unchanged =
      (row.shirtNumber ?? null) === (values.shirtNumber ?? null) &&
      (row.role ?? null) === (values.role ?? null) &&
      (row.endDate ?? null) === (values.endDate ?? null) &&
      (row.competitionSeasonId ?? null) === (values.competitionSeasonId ?? null);
    if (unchanged) return { row, action: "unchanged" };
    const [updated] = await db
      .update(playerSeasonMemberships)
      .set({
        shirtNumber: values.shirtNumber ?? row.shirtNumber,
        role: values.role ?? row.role,
        endDate: values.endDate ?? row.endDate,
        competitionSeasonId: values.competitionSeasonId ?? row.competitionSeasonId,
        updatedAt: new Date(),
      })
      .where(eq(playerSeasonMemberships.id, row.id))
      .returning();
    return { row: updated!, action: "update" };
  }

  const [inserted] = await db.insert(playerSeasonMemberships).values(values).returning();
  return { row: inserted!, action: "insert" };
}
