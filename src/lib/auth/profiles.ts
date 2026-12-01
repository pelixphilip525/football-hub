import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { userProfiles } from "@/lib/db/schema";
import { requireAuthSession } from "./session";

export type UserProfileRecord = {
  id: string;
  supabaseUserId: string;
  displayName: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Upsert Neon profile for a verified Supabase user id. */
export async function ensureUserProfile(
  supabaseUserId: string,
  displayName?: string | null,
): Promise<UserProfileRecord> {
  const db = getDb();
  const existing = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.supabaseUserId, supabaseUserId))
    .limit(1);

  if (existing[0]) {
    if (displayName && displayName !== existing[0].displayName) {
      const updated = await db
        .update(userProfiles)
        .set({ displayName, updatedAt: new Date() })
        .where(eq(userProfiles.supabaseUserId, supabaseUserId))
        .returning();
      return mapProfile(updated[0]!);
    }
    return mapProfile(existing[0]);
  }

  const inserted = await db
    .insert(userProfiles)
    .values({
      supabaseUserId,
      displayName: displayName ?? null,
    })
    .returning();

  return mapProfile(inserted[0]!);
}

/**
 * Return the authenticated user's own Neon profile only.
 * Ownership is enforced by matching session user id — never accept arbitrary ids from clients.
 */
export async function getOwnUserProfile(): Promise<UserProfileRecord> {
  const session = await requireAuthSession();
  return ensureUserProfile(session.userId!, session.email);
}

/**
 * Attempt to read a profile by id only if it belongs to the current session user.
 */
export async function getUserProfileIfOwned(profileId: string) {
  const session = await requireAuthSession();
  const db = getDb();
  const rows = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.id, profileId))
    .limit(1);

  const profile = rows[0];
  if (!profile || profile.supabaseUserId !== session.userId) {
    throw new Error("Forbidden");
  }
  return mapProfile(profile);
}

function mapProfile(row: typeof userProfiles.$inferSelect): UserProfileRecord {
  return {
    id: row.id,
    supabaseUserId: row.supabaseUserId,
    displayName: row.displayName,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
