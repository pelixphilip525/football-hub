import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { matchLineupPlayers, matchLineups } from "@/lib/db/schema";
import { uuidSchema } from "@/lib/db/validation/common";
import { SCOPED_LIST_HARD_LIMIT } from "./pagination";

export async function listMatchLineups(matchId: string) {
  const parsed = uuidSchema.parse(matchId);
  const db = getDb();
  return db
    .select({
      id: matchLineups.id,
      matchId: matchLineups.matchId,
      teamId: matchLineups.teamId,
      formation: matchLineups.formation,
      isConfirmed: matchLineups.isConfirmed,
      isPredicted: matchLineups.isPredicted,
      coachId: matchLineups.coachId,
      createdAt: matchLineups.createdAt,
      updatedAt: matchLineups.updatedAt,
    })
    .from(matchLineups)
    .where(eq(matchLineups.matchId, parsed))
    .limit(SCOPED_LIST_HARD_LIMIT);
}

export async function listLineupPlayers(lineupId: string) {
  const parsed = uuidSchema.parse(lineupId);
  const db = getDb();
  return db
    .select({
      id: matchLineupPlayers.id,
      lineupId: matchLineupPlayers.lineupId,
      playerId: matchLineupPlayers.playerId,
      isStarter: matchLineupPlayers.isStarter,
      shirtNumber: matchLineupPlayers.shirtNumber,
      positionCode: matchLineupPlayers.positionCode,
      gridX: matchLineupPlayers.gridX,
      gridY: matchLineupPlayers.gridY,
      sortOrder: matchLineupPlayers.sortOrder,
    })
    .from(matchLineupPlayers)
    .where(eq(matchLineupPlayers.lineupId, parsed))
    .orderBy(asc(matchLineupPlayers.sortOrder))
    .limit(SCOPED_LIST_HARD_LIMIT);
}

export async function findConfirmedLineup(matchId: string, teamId: string) {
  const db = getDb();
  const rows = await db
    .select({
      id: matchLineups.id,
      matchId: matchLineups.matchId,
      teamId: matchLineups.teamId,
      formation: matchLineups.formation,
      isConfirmed: matchLineups.isConfirmed,
      isPredicted: matchLineups.isPredicted,
      coachId: matchLineups.coachId,
    })
    .from(matchLineups)
    .where(
      and(
        eq(matchLineups.matchId, uuidSchema.parse(matchId)),
        eq(matchLineups.teamId, uuidSchema.parse(teamId)),
        eq(matchLineups.isConfirmed, true),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}
