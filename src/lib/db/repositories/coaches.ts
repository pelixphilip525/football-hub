import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  coachAppointments,
  coachNationalities,
  coaches,
} from "@/lib/db/schema";
import { cursorPageSchema, uuidSchema } from "@/lib/db/validation/common";
import { buildCursorPage } from "./pagination";
import { findCanonicalByExternalId } from "./external-ids";

export async function findCoachById(id: string) {
  const parsed = uuidSchema.parse(id);
  const db = getDb();
  const rows = await db.select().from(coaches).where(eq(coaches.id, parsed)).limit(1);
  return rows[0] ?? null;
}

export async function findCoachBySlug(slug: string) {
  const db = getDb();
  const rows = await db.select().from(coaches).where(eq(coaches.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function findCoachByEntityId(entityId: string) {
  const parsed = uuidSchema.parse(entityId);
  const db = getDb();
  const rows = await db.select().from(coaches).where(eq(coaches.entityId, parsed)).limit(1);
  return rows[0] ?? null;
}

export async function findCoachByExternalId(providerCode: string, externalId: string) {
  const mapping = await findCanonicalByExternalId({
    providerCode,
    entityKind: "coach",
    externalId,
  });
  if (!mapping) return null;
  return findCoachByEntityId(mapping.canonicalEntityId);
}

export async function listCoaches(input: unknown) {
  const page = cursorPageSchema.parse(input);
  const db = getDb();
  const rows = await db
    .select()
    .from(coaches)
    .where(
      and(
        eq(coaches.isArchived, false),
        page.cursor ? gt(coaches.id, page.cursor) : undefined,
      ),
    )
    .orderBy(asc(coaches.id))
    .limit(page.limit + 1);
  return buildCursorPage(rows, page.limit);
}

export async function listCoachAppointments(coachId: string) {
  const parsed = uuidSchema.parse(coachId);
  const db = getDb();
  return db
    .select()
    .from(coachAppointments)
    .where(eq(coachAppointments.coachId, parsed))
    .orderBy(desc(coachAppointments.startDate))
    .limit(200);
}

export async function getCurrentCoachAppointments(coachId: string) {
  const parsed = uuidSchema.parse(coachId);
  const db = getDb();
  return db
    .select()
    .from(coachAppointments)
    .where(and(eq(coachAppointments.coachId, parsed), isNull(coachAppointments.endDate)))
    .orderBy(desc(coachAppointments.startDate));
}

export async function upsertCoach(input: {
  entityId: string;
  slug: string;
  fullName: string;
  displayName: string;
  dateOfBirth?: string | null;
  status?: string;
}): Promise<{ row: typeof coaches.$inferSelect; action: "insert" | "update" | "unchanged" }> {
  const db = getDb();
  const entityId = uuidSchema.parse(input.entityId);
  let existing =
    (await db.select().from(coaches).where(eq(coaches.entityId, entityId)).limit(1))[0] ?? null;
  if (!existing) {
    existing =
      (await db.select().from(coaches).where(eq(coaches.slug, input.slug)).limit(1))[0] ?? null;
  }

  const values = {
    entityId,
    slug: input.slug,
    fullName: input.fullName,
    displayName: input.displayName,
    dateOfBirth: input.dateOfBirth ?? null,
    status: input.status ?? "active",
  };

  if (existing) {
    const unchanged =
      existing.slug === values.slug &&
      existing.fullName === values.fullName &&
      existing.displayName === values.displayName &&
      (existing.dateOfBirth ?? null) === (values.dateOfBirth ?? null) &&
      existing.status === values.status;
    if (unchanged) return { row: existing, action: "unchanged" };
    const [row] = await db
      .update(coaches)
      .set({
        slug: values.slug,
        fullName: values.fullName,
        displayName: values.displayName,
        dateOfBirth: values.dateOfBirth ?? existing.dateOfBirth,
        status: values.status,
        updatedAt: new Date(),
      })
      .where(eq(coaches.id, existing.id))
      .returning();
    return { row: row!, action: "update" };
  }

  const [row] = await db.insert(coaches).values(values).returning();
  return { row: row!, action: "insert" };
}

export async function upsertCoachNationality(input: {
  coachId: string;
  countryId: string;
  isPrimary?: boolean;
}): Promise<{ action: "insert" | "unchanged" }> {
  const db = getDb();
  const coachId = uuidSchema.parse(input.coachId);
  const countryId = uuidSchema.parse(input.countryId);
  const existing = await db
    .select()
    .from(coachNationalities)
    .where(
      and(
        eq(coachNationalities.coachId, coachId),
        eq(coachNationalities.countryId, countryId),
      ),
    )
    .limit(1);
  if (existing[0]) return { action: "unchanged" };
  await db.insert(coachNationalities).values({
    coachId,
    countryId,
    isPrimary: input.isPrimary ?? false,
  });
  return { action: "insert" };
}

/**
 * Appointment upsert. Historical appointments must include endDate when known.
 * Never marks a historical appointment as current (endDate null) without evidence.
 */
export async function upsertCoachAppointment(input: {
  coachId: string;
  teamId: string;
  role?: string;
  startDate: string;
  endDate?: string | null;
}): Promise<{
  row: typeof coachAppointments.$inferSelect;
  action: "insert" | "update" | "unchanged";
}> {
  const db = getDb();
  const coachId = uuidSchema.parse(input.coachId);
  const teamId = uuidSchema.parse(input.teamId);
  const role = input.role ?? "head_coach";

  const existing = await db
    .select()
    .from(coachAppointments)
    .where(
      and(
        eq(coachAppointments.coachId, coachId),
        eq(coachAppointments.teamId, teamId),
        eq(coachAppointments.startDate, input.startDate),
        eq(coachAppointments.role, role),
      ),
    )
    .limit(1);

  const values = {
    coachId,
    teamId,
    role,
    startDate: input.startDate,
    endDate: input.endDate ?? null,
  };

  if (existing[0]) {
    const row = existing[0];
    const unchanged = (row.endDate ?? null) === (values.endDate ?? null);
    if (unchanged) return { row, action: "unchanged" };
    // Do not clear a known endDate with null
    const endDate =
      values.endDate != null ? values.endDate : row.endDate;
    const [updated] = await db
      .update(coachAppointments)
      .set({ endDate, updatedAt: new Date() })
      .where(eq(coachAppointments.id, row.id))
      .returning();
    return { row: updated!, action: "update" };
  }

  const [inserted] = await db.insert(coachAppointments).values(values).returning();
  return { row: inserted!, action: "insert" };
}
