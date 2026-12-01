import { and, asc, desc, eq, gt } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { coachAppointments, coaches } from "@/lib/db/schema";
import { cursorPageSchema, uuidSchema } from "@/lib/db/validation/common";
import { buildCursorPage } from "./pagination";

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
