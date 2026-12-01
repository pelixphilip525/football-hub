import { and, desc, eq, gt } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { transfers } from "@/lib/db/schema";
import { cursorPageSchema, uuidSchema } from "@/lib/db/validation/common";
import { buildCursorPage } from "./pagination";

export async function findTransferById(id: string) {
  const parsed = uuidSchema.parse(id);
  const db = getDb();
  const rows = await db.select().from(transfers).where(eq(transfers.id, parsed)).limit(1);
  return rows[0] ?? null;
}

export async function listTransfersForPlayer(playerId: string, input: unknown = {}) {
  const page = cursorPageSchema.parse(input);
  const parsed = uuidSchema.parse(playerId);
  const db = getDb();
  const rows = await db
    .select()
    .from(transfers)
    .where(
      and(
        eq(transfers.playerId, parsed),
        page.cursor ? gt(transfers.id, page.cursor) : undefined,
      ),
    )
    .orderBy(desc(transfers.effectiveDate), desc(transfers.id))
    .limit(page.limit + 1);
  return buildCursorPage(rows, page.limit);
}
