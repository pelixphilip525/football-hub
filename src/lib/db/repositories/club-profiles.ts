import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { clubProfiles } from "@/lib/db/schema";
import { uuidSchema } from "@/lib/db/validation/common";

export async function findClubProfileByTeamId(teamId: string) {
  const parsed = uuidSchema.parse(teamId);
  const db = getDb();
  const rows = await db
    .select()
    .from(clubProfiles)
    .where(eq(clubProfiles.teamId, parsed))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Upsert club_profiles by team UUID (PK). Never uses entity_registry id as team_id.
 * When `preserveExistingNullables` is true, null/undefined incoming values do not
 * clear already-populated optional columns (repair-safe merge).
 */
export async function upsertClubProfile(input: {
  teamId: string;
  city?: string | null;
  venueStadiumId?: string | null;
  websiteUrl?: string | null;
  preserveExistingNullables?: boolean;
}): Promise<{
  row: typeof clubProfiles.$inferSelect;
  action: "insert" | "update" | "unchanged";
}> {
  const db = getDb();
  const teamId = uuidSchema.parse(input.teamId);
  const existing =
    (await db.select().from(clubProfiles).where(eq(clubProfiles.teamId, teamId)).limit(1))[0] ??
    null;
  const preserve = input.preserveExistingNullables === true;

  const pickNullable = (
    incoming: string | null | undefined,
    previous: string | null | undefined,
  ): string | null => {
    if (incoming === undefined) {
      return previous ?? null;
    }
    if (incoming == null || incoming.trim() === "") {
      return preserve ? (previous ?? null) : null;
    }
    return incoming.trim();
  };

  const pickVenue = (
    incoming: string | null | undefined,
    previous: string | null | undefined,
  ): string | null => {
    if (incoming === undefined) {
      return previous ?? null;
    }
    if (incoming == null || incoming.trim() === "") {
      return preserve ? (previous ?? null) : null;
    }
    return uuidSchema.parse(incoming);
  };

  const values = {
    teamId,
    city: pickNullable(input.city, existing?.city),
    venueStadiumId: pickVenue(input.venueStadiumId, existing?.venueStadiumId),
    websiteUrl: pickNullable(input.websiteUrl, existing?.websiteUrl),
  };

  if (existing) {
    const unchanged =
      existing.city === values.city &&
      existing.venueStadiumId === values.venueStadiumId &&
      existing.websiteUrl === values.websiteUrl;
    if (unchanged) {
      return { row: existing, action: "unchanged" };
    }
    const updated = await db
      .update(clubProfiles)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(clubProfiles.teamId, teamId))
      .returning();
    return { row: updated[0]!, action: "update" };
  }

  const inserted = await db.insert(clubProfiles).values(values).returning();
  return { row: inserted[0]!, action: "insert" };
}
