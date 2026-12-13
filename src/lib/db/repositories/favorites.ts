import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { userFavorites, userProfiles } from "@/lib/db/schema";
import { ownershipSchema, uuidSchema } from "@/lib/db/validation/common";
import { z } from "zod";

async function requireOwnedProfile(supabaseUserId: string) {
  ownershipSchema.parse({ supabaseUserId });
  const db = getDb();
  const rows = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.supabaseUserId, supabaseUserId))
    .limit(1);
  if (!rows[0]) throw new Error("Profile not found for authenticated user");
  return rows[0];
}

const favoriteInputSchema = z.object({
  supabaseUserId: z.string().min(1),
  favoriteType: z.enum(["team", "player", "competition", "match"]),
  teamId: z.string().uuid().optional(),
  playerId: z.string().uuid().optional(),
  competitionId: z.string().uuid().optional(),
  matchId: z.string().uuid().optional(),
});

export async function listFavoritesForUser(supabaseUserId: string) {
  const profile = await requireOwnedProfile(supabaseUserId);
  const db = getDb();
  return db
    .select({
      id: userFavorites.id,
      userProfileId: userFavorites.userProfileId,
      favoriteType: userFavorites.favoriteType,
      teamId: userFavorites.teamId,
      playerId: userFavorites.playerId,
      competitionId: userFavorites.competitionId,
      matchId: userFavorites.matchId,
      createdAt: userFavorites.createdAt,
      updatedAt: userFavorites.updatedAt,
    })
    .from(userFavorites)
    .where(eq(userFavorites.userProfileId, profile.id))
    .limit(200);
}

export async function addFavorite(input: unknown) {
  const parsed = favoriteInputSchema.parse(input);
  const profile = await requireOwnedProfile(parsed.supabaseUserId);
  const db = getDb();
  const inserted = await db
    .insert(userFavorites)
    .values({
      userProfileId: profile.id,
      favoriteType: parsed.favoriteType,
      teamId: parsed.teamId ?? null,
      playerId: parsed.playerId ?? null,
      competitionId: parsed.competitionId ?? null,
      matchId: parsed.matchId ?? null,
    })
    .returning();
  return inserted[0]!;
}

export async function removeFavorite(supabaseUserId: string, favoriteId: string) {
  const profile = await requireOwnedProfile(supabaseUserId);
  const db = getDb();
  const deleted = await db
    .delete(userFavorites)
    .where(
      and(
        eq(userFavorites.id, uuidSchema.parse(favoriteId)),
        eq(userFavorites.userProfileId, profile.id),
      ),
    )
    .returning();
  if (!deleted[0]) throw new Error("Forbidden or favorite not found");
  return deleted[0];
}
