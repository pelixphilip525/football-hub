import { and, eq, gt, isNull, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { matches } from "@/lib/db/schema";

const matchCursorSchema = z.object({
  kickoffAt: z.string().datetime().nullable(),
  id: z.string().uuid(),
});

export type MatchListCursor = z.infer<typeof matchCursorSchema>;

export function encodeMatchCursor(cursor: MatchListCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeMatchCursor(raw: string): MatchListCursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid match list cursor");
  }
  return matchCursorSchema.parse(parsed);
}

export function matchCursorFromRow(row: {
  id: string;
  kickoffAt: Date | null;
}): string {
  return encodeMatchCursor({
    id: row.id,
    kickoffAt: row.kickoffAt ? row.kickoffAt.toISOString() : null,
  });
}

/**
 * Stable keyset condition for ORDER BY kickoff_at ASC NULLS LAST, id ASC.
 * Equal kickoffs advance by id; null kickoffs sort after all concrete times.
 */
export function matchCursorCondition(rawCursor: string | undefined): SQL | undefined {
  if (!rawCursor) return undefined;
  const cursor = decodeMatchCursor(rawCursor);
  if (cursor.kickoffAt === null) {
    return and(isNull(matches.kickoffAt), gt(matches.id, cursor.id));
  }
  const kickoff = new Date(cursor.kickoffAt);
  return or(
    gt(matches.kickoffAt, kickoff),
    and(eq(matches.kickoffAt, kickoff), gt(matches.id, cursor.id)),
    isNull(matches.kickoffAt),
  );
}
