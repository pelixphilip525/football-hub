import { asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { matchEvents } from "@/lib/db/schema";
import { z } from "zod";
import { SCOPED_LIST_HARD_LIMIT } from "./pagination";

const matchEventsInputSchema = z.object({
  matchId: z.string().uuid(),
  limit: z.coerce.number().int().min(1).max(SCOPED_LIST_HARD_LIMIT).default(200),
});

export async function listMatchEvents(
  input: string | { matchId: string; limit?: number },
) {
  const parsed =
    typeof input === "string"
      ? matchEventsInputSchema.parse({ matchId: input })
      : matchEventsInputSchema.parse(input);
  const db = getDb();
  return db
    .select({
      id: matchEvents.id,
      matchId: matchEvents.matchId,
      eventKey: matchEvents.eventKey,
      sequence: matchEvents.sequence,
      eventType: matchEvents.eventType,
      period: matchEvents.period,
      minute: matchEvents.minute,
      extraMinute: matchEvents.extraMinute,
      teamId: matchEvents.teamId,
      playerId: matchEvents.playerId,
      secondaryPlayerId: matchEvents.secondaryPlayerId,
    })
    .from(matchEvents)
    .where(eq(matchEvents.matchId, parsed.matchId))
    .orderBy(asc(matchEvents.sequence))
    .limit(parsed.limit);
}
