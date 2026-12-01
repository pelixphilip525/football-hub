import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  playerMatchStatistics,
  playerSeasonStatistics,
  teamMatchStatistics,
  teamSeasonStatistics,
} from "@/lib/db/schema";
import { uuidSchema } from "@/lib/db/validation/common";

export async function getTeamMatchStatistics(matchId: string) {
  const parsed = uuidSchema.parse(matchId);
  const db = getDb();
  return db
    .select()
    .from(teamMatchStatistics)
    .where(eq(teamMatchStatistics.matchId, parsed));
}

export async function getPlayerMatchStatistics(matchId: string) {
  const parsed = uuidSchema.parse(matchId);
  const db = getDb();
  return db
    .select()
    .from(playerMatchStatistics)
    .where(eq(playerMatchStatistics.matchId, parsed))
    .limit(80);
}

export async function getPlayerSeasonStatistics(
  competitionSeasonId: string,
  playerId: string,
) {
  const db = getDb();
  return db
    .select()
    .from(playerSeasonStatistics)
    .where(
      and(
        eq(
          playerSeasonStatistics.competitionSeasonId,
          uuidSchema.parse(competitionSeasonId),
        ),
        eq(playerSeasonStatistics.playerId, uuidSchema.parse(playerId)),
      ),
    );
}

export async function getTeamSeasonStatistics(
  competitionSeasonId: string,
  teamId: string,
) {
  const db = getDb();
  const rows = await db
    .select()
    .from(teamSeasonStatistics)
    .where(
      and(
        eq(
          teamSeasonStatistics.competitionSeasonId,
          uuidSchema.parse(competitionSeasonId),
        ),
        eq(teamSeasonStatistics.teamId, uuidSchema.parse(teamId)),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}
