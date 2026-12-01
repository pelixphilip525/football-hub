import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { playerSeasonMemberships, players } from "@/lib/db/schema";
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

export async function findPlayerByExternalId(providerCode: string, externalId: string) {
  const mapping = await findCanonicalByExternalId({
    providerCode,
    entityKind: "player",
    externalId,
  });
  if (!mapping) return null;
  const db = getDb();
  const rows = await db
    .select()
    .from(players)
    .where(eq(players.entityId, mapping.canonicalEntityId))
    .limit(1);
  return rows[0] ?? null;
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
