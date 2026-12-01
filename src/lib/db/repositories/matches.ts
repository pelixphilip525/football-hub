import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { competitionSeasons, matchScores, matches, matchStatusHistory } from "@/lib/db/schema";
import { cursorPageSchema, uuidSchema } from "@/lib/db/validation/common";
import { z } from "zod";
import { buildCursorPage } from "./pagination";
import { matchCursorCondition, matchCursorFromRow } from "./match-cursors";

const MATCH_STATUSES = [
  "scheduled",
  "live",
  "finished",
  "postponed",
  "suspended",
  "abandoned",
  "cancelled",
  "awarded",
] as const;

const matchFilterSchema = cursorPageSchema
  .omit({ cursor: true })
  .extend({
    cursor: z.string().min(1).optional(),
    status: z.enum(MATCH_STATUSES).optional(),
    window: z.enum(["upcoming", "completed", "live"]).optional(),
    competitionId: z.string().uuid().optional(),
    competitionSeasonId: z.string().uuid().optional(),
    homeTeamId: z.string().uuid().optional(),
    awayTeamId: z.string().uuid().optional(),
    teamId: z.string().uuid().optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.window && value.status) {
      ctx.addIssue({
        code: "custom",
        message: "Use either window or status, not both",
        path: ["window"],
      });
    }
  });

export type MatchListFilters = z.infer<typeof matchFilterSchema>;

const matchListColumns = {
  id: matches.id,
  competitionSeasonId: matches.competitionSeasonId,
  stageId: matches.stageId,
  homeTeamId: matches.homeTeamId,
  awayTeamId: matches.awayTeamId,
  stadiumId: matches.stadiumId,
  status: matches.status,
  kickoffAt: matches.kickoffAt,
  kickoffPrecision: matches.kickoffPrecision,
  matchday: matches.matchday,
  roundName: matches.roundName,
  isNeutralVenue: matches.isNeutralVenue,
  attendance: matches.attendance,
  contentHash: matches.contentHash,
  createdAt: matches.createdAt,
  updatedAt: matches.updatedAt,
} as const;

/**
 * Assembles SQL filters applied before pagination.
 * For `competitionId`, pass resolved season ids (tests) or let `listMatches`
 * attach a correlated `competition_seasons` subquery.
 */
export function buildMatchFilterConditions(
  page: MatchListFilters,
  options: {
    now?: Date;
    competitionSeasonIds?: string[];
    includeCompetitionSubquery?: boolean;
  } = {},
): SQL | undefined {
  const now = options.now ?? new Date();
  const conditions: Array<SQL | undefined> = [];

  if (page.homeTeamId) {
    conditions.push(eq(matches.homeTeamId, page.homeTeamId));
  }
  if (page.awayTeamId) {
    conditions.push(eq(matches.awayTeamId, page.awayTeamId));
  }
  if (page.teamId) {
    conditions.push(
      or(
        eq(matches.homeTeamId, page.teamId),
        eq(matches.awayTeamId, page.teamId),
      ),
    );
  }
  if (page.competitionSeasonId) {
    conditions.push(eq(matches.competitionSeasonId, page.competitionSeasonId));
  }
  if (page.competitionId) {
    if (options.competitionSeasonIds) {
      conditions.push(
        inArray(matches.competitionSeasonId, options.competitionSeasonIds),
      );
    } else if (options.includeCompetitionSubquery) {
      conditions.push(
        inArray(
          matches.competitionSeasonId,
          getDb()
            .select({ id: competitionSeasons.id })
            .from(competitionSeasons)
            .where(eq(competitionSeasons.competitionId, page.competitionId)),
        ),
      );
    }
  }

  if (page.window === "live") {
    conditions.push(eq(matches.status, "live"));
  } else if (page.window === "completed") {
    conditions.push(inArray(matches.status, ["finished", "awarded"]));
  } else if (page.window === "upcoming") {
    conditions.push(
      and(
        eq(matches.status, "scheduled"),
        or(isNull(matches.kickoffAt), gte(matches.kickoffAt, now)),
      ),
    );
  } else if (page.status) {
    conditions.push(eq(matches.status, page.status));
  }

  if (page.from) conditions.push(gte(matches.kickoffAt, page.from));
  if (page.to) conditions.push(lte(matches.kickoffAt, page.to));
  conditions.push(matchCursorCondition(page.cursor));

  return and(...conditions);
}

export async function findMatchById(id: string) {
  const parsed = uuidSchema.parse(id);
  const db = getDb();
  const rows = await db
    .select(matchListColumns)
    .from(matches)
    .where(eq(matches.id, parsed))
    .limit(1);
  return rows[0] ?? null;
}

export async function listMatches(input: unknown) {
  const page = matchFilterSchema.parse(input);
  const db = getDb();
  const where = buildMatchFilterConditions(page, {
    includeCompetitionSubquery: true,
  });

  const rows = await db
    .select(matchListColumns)
    .from(matches)
    .where(where)
    .orderBy(sql`${matches.kickoffAt} ASC NULLS LAST`, asc(matches.id))
    .limit(page.limit + 1);

  return buildCursorPage(rows, page.limit, matchCursorFromRow);
}

export async function findMatchByFixtureWindow(input: {
  competitionSeasonId: string;
  homeTeamId: string;
  awayTeamId: string;
  kickoffFrom: Date;
  kickoffTo: Date;
}) {
  const db = getDb();
  const rows = await db
    .select({ id: matches.id })
    .from(matches)
    .where(
      and(
        eq(matches.competitionSeasonId, uuidSchema.parse(input.competitionSeasonId)),
        eq(matches.homeTeamId, uuidSchema.parse(input.homeTeamId)),
        eq(matches.awayTeamId, uuidSchema.parse(input.awayTeamId)),
        gte(matches.kickoffAt, input.kickoffFrom),
        lte(matches.kickoffAt, input.kickoffTo),
      ),
    )
    .limit(2);
  if (rows.length > 1) {
    return { kind: "ambiguous" as const, ids: rows.map((r) => r.id) };
  }
  if (rows.length === 1) {
    return { kind: "found" as const, id: rows[0]!.id };
  }
  return { kind: "not_found" as const };
}

export type MatchUpsertInput = {
  matchId?: string | null;
  competitionSeasonId: string;
  homeTeamId: string;
  awayTeamId: string;
  stageId?: string | null;
  stadiumId?: string | null;
  status: (typeof MATCH_STATUSES)[number];
  kickoffAt?: Date | null;
  kickoffPrecision?: string | null;
  matchday?: number | null;
  roundName?: string | null;
  isNeutralVenue?: boolean;
  attendance?: number | null;
  contentHash?: string | null;
  allowFixtureMerge?: boolean;
  kickoffHourStart?: Date | null;
  kickoffHourEnd?: Date | null;
  scores?: {
    homeScoreFt?: number | null;
    awayScoreFt?: number | null;
    homeScoreHt?: number | null;
    awayScoreHt?: number | null;
    homeScoreEt?: number | null;
    awayScoreEt?: number | null;
    homeScorePen?: number | null;
    awayScorePen?: number | null;
    winnerTeamId?: string | null;
  };
};

export async function upsertMatchWithScores(
  input: MatchUpsertInput,
): Promise<{
  row: typeof matches.$inferSelect;
  action: "insert" | "update" | "unchanged";
}> {
  const db = getDb();
  let existing: typeof matches.$inferSelect | null = null;

  if (input.matchId) {
    existing = await findMatchById(input.matchId);
  } else if (
    input.allowFixtureMerge &&
    input.kickoffHourStart &&
    input.kickoffHourEnd
  ) {
    const found = await findMatchByFixtureWindow({
      competitionSeasonId: input.competitionSeasonId,
      homeTeamId: input.homeTeamId,
      awayTeamId: input.awayTeamId,
      kickoffFrom: input.kickoffHourStart,
      kickoffTo: input.kickoffHourEnd,
    });
    if (found.kind === "found") {
      existing = await findMatchById(found.id);
    }
  }

  const values = {
    competitionSeasonId: uuidSchema.parse(input.competitionSeasonId),
    stageId: input.stageId ? uuidSchema.parse(input.stageId) : null,
    homeTeamId: uuidSchema.parse(input.homeTeamId),
    awayTeamId: uuidSchema.parse(input.awayTeamId),
    stadiumId: input.stadiumId ? uuidSchema.parse(input.stadiumId) : null,
    status: input.status,
    kickoffAt: input.kickoffAt ?? null,
    kickoffPrecision: input.kickoffPrecision ?? "exact",
    matchday: input.matchday ?? null,
    roundName: input.roundName ?? null,
    isNeutralVenue: input.isNeutralVenue ?? false,
    attendance: input.attendance ?? null,
    contentHash: input.contentHash ?? null,
  };

  if (existing) {
    const unchanged =
      existing.status === values.status &&
      (existing.kickoffAt?.toISOString() ?? null) ===
        (values.kickoffAt?.toISOString() ?? null) &&
      existing.stadiumId === values.stadiumId &&
      existing.stageId === values.stageId &&
      existing.matchday === values.matchday &&
      existing.roundName === values.roundName &&
      existing.isNeutralVenue === values.isNeutralVenue &&
      existing.attendance === values.attendance &&
      existing.contentHash === values.contentHash;
    if (unchanged) {
      if (input.scores) {
        await upsertMatchScores(existing.id, input.scores);
      }
      return { row: existing, action: "unchanged" };
    }
    const statusChanged = existing.status !== values.status;
    const kickoffChanged =
      (existing.kickoffAt?.toISOString() ?? null) !==
      (values.kickoffAt?.toISOString() ?? null);
    const updated = await db
      .update(matches)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(matches.id, existing.id))
      .returning();
    const row = updated[0]!;
    if (input.scores) {
      await upsertMatchScores(row.id, input.scores);
    }
    if (statusChanged) {
      await db.insert(matchStatusHistory).values({
        matchId: row.id,
        status: values.status,
        note: null,
      });
    } else if (kickoffChanged) {
      await db.insert(matchStatusHistory).values({
        matchId: row.id,
        status: values.status,
        note: "kickoff_at_changed",
      });
    }
    return { row, action: "update" };
  }

  const inserted = await db.insert(matches).values(values).returning();
  const row = inserted[0]!;
  if (input.scores) {
    await upsertMatchScores(row.id, input.scores);
  }
  await db.insert(matchStatusHistory).values({
    matchId: row.id,
    status: values.status,
    note: null,
  });
  return { row, action: "insert" };
}

async function upsertMatchScores(
  matchId: string,
  scores: NonNullable<MatchUpsertInput["scores"]>,
) {
  const db = getDb();
  const values = {
    matchId: uuidSchema.parse(matchId),
    homeScoreFt: scores.homeScoreFt ?? null,
    awayScoreFt: scores.awayScoreFt ?? null,
    homeScoreHt: scores.homeScoreHt ?? null,
    awayScoreHt: scores.awayScoreHt ?? null,
    homeScoreEt: scores.homeScoreEt ?? null,
    awayScoreEt: scores.awayScoreEt ?? null,
    homeScorePen: scores.homeScorePen ?? null,
    awayScorePen: scores.awayScorePen ?? null,
    winnerTeamId: scores.winnerTeamId ? uuidSchema.parse(scores.winnerTeamId) : null,
  };
  const existing = await db
    .select()
    .from(matchScores)
    .where(eq(matchScores.matchId, values.matchId))
    .limit(1);
  if (existing[0]) {
    const row = existing[0];
    const unchanged =
      row.homeScoreFt === values.homeScoreFt &&
      row.awayScoreFt === values.awayScoreFt &&
      row.homeScoreHt === values.homeScoreHt &&
      row.awayScoreHt === values.awayScoreHt &&
      row.homeScoreEt === values.homeScoreEt &&
      row.awayScoreEt === values.homeScoreEt &&
      row.homeScorePen === values.homeScorePen &&
      row.awayScorePen === values.awayScorePen &&
      row.winnerTeamId === values.winnerTeamId;
    if (unchanged) return;
    await db
      .update(matchScores)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(matchScores.matchId, values.matchId));
    return;
  }
  await db.insert(matchScores).values(values);
}
