import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { standingRows, standings } from "@/lib/db/schema";
import { uuidSchema } from "@/lib/db/validation/common";

export async function listStandingsForSeason(competitionSeasonId: string) {
  const parsed = uuidSchema.parse(competitionSeasonId);
  const db = getDb();
  return db
    .select()
    .from(standings)
    .where(eq(standings.competitionSeasonId, parsed));
}

export async function listStandingRows(standingsId: string) {
  const parsed = uuidSchema.parse(standingsId);
  const db = getDb();
  return db
    .select()
    .from(standingRows)
    .where(eq(standingRows.standingsId, parsed))
    .orderBy(asc(standingRows.rank))
    .limit(100);
}

export async function findStandingRow(standingsId: string, teamId: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(standingRows)
    .where(
      and(
        eq(standingRows.standingsId, uuidSchema.parse(standingsId)),
        eq(standingRows.teamId, uuidSchema.parse(teamId)),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}
