import {
  boolean,
  date,
  index,
  numeric,
  pgSchema,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import {
  competitionSeasons,
  competitions,
  players,
  teams,
} from "./core";
import { timestamps } from "./_shared";

export const historySchema = pgSchema("history");

export const transfers = historySchema.table(
  "transfers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "restrict" }),
    fromTeamId: uuid("from_team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    toTeamId: uuid("to_team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    transferType: text("transfer_type").notNull(),
    announcedDate: date("announced_date"),
    effectiveDate: date("effective_date"),
    feeAmount: numeric("fee_amount", { precision: 14, scale: 2 }),
    feeCurrency: text("fee_currency"),
    feeUndisclosed: boolean("fee_undisclosed").default(false).notNull(),
    confidence: text("confidence").default("medium"),
    sourceRef: text("source_ref"),
    contentHash: text("content_hash"),
    ...timestamps,
  },
  (t) => [
    index("transfers_player_date_idx").on(t.playerId, t.effectiveDate),
    index("transfers_to_team_idx").on(t.toTeamId, t.effectiveDate),
  ],
);

export const trophies = historySchema.table("trophies", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  competitionId: uuid("competition_id").references(() => competitions.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

export const teamAchievements = historySchema.table(
  "team_achievements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    trophyId: uuid("trophy_id").references(() => trophies.id, {
      onDelete: "set null",
    }),
    competitionSeasonId: uuid("competition_season_id").references(
      () => competitionSeasons.id,
      { onDelete: "set null" },
    ),
    title: text("title").notNull(),
    achievedOn: date("achieved_on"),
    sourceRef: text("source_ref"),
    ...timestamps,
  },
  (t) => [index("team_achievements_team_idx").on(t.teamId)],
);

export const awards = historySchema.table(
  "awards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    awardScope: text("award_scope").notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("awards_slug_unique").on(t.slug)],
);

export const awardWinners = historySchema.table(
  "award_winners",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    awardId: uuid("award_id")
      .notNull()
      .references(() => awards.id, { onDelete: "cascade" }),
    competitionSeasonId: uuid("competition_season_id").references(
      () => competitionSeasons.id,
      { onDelete: "set null" },
    ),
    playerId: uuid("player_id").references(() => players.id, {
      onDelete: "set null",
    }),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    year: smallint("year"),
    sourceRef: text("source_ref"),
    ...timestamps,
  },
  (t) => [index("award_winners_award_idx").on(t.awardId, t.year)],
);

export const competitionChampions = historySchema.table(
  "competition_champions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    competitionSeasonId: uuid("competition_season_id")
      .notNull()
      .references(() => competitionSeasons.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    sourceRef: text("source_ref"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("competition_champions_season_unique").on(t.competitionSeasonId),
  ],
);

export const rivalries = historySchema.table(
  "rivalries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamAId: uuid("team_a_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    teamBId: uuid("team_b_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name"),
    description: text("description"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("rivalries_teams_unique").on(t.teamAId, t.teamBId),
    index("rivalries_team_a_idx").on(t.teamAId),
  ],
);

export const historicalMilestones = historySchema.table(
  "historical_milestones",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityKind: text("entity_kind").notNull(),
    entityId: uuid("entity_id"),
    title: text("title").notNull(),
    occurredOn: date("occurred_on"),
    description: text("description"),
    sourceRef: text("source_ref"),
    confidence: text("confidence").default("medium"),
    ...timestamps,
  },
  (t) => [index("historical_milestones_entity_idx").on(t.entityKind, t.entityId)],
);

export const newsArticles = historySchema.table(
  "news_articles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    title: text("title").notNull(),
    sourceName: text("source_name").notNull(),
    canonicalUrl: text("canonical_url"),
    sourceProvider: text("source_provider"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    license: text("license"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("news_articles_canonical_url_unique").on(t.canonicalUrl).where(sql`${t.canonicalUrl} is not null`),
    uniqueIndex("news_articles_dated_unique").on(t.sourceName, t.title, t.publishedAt).where(sql`${t.publishedAt} is not null`),
    uniqueIndex("news_articles_undated_unique").on(t.sourceName, t.title).where(sql`${t.canonicalUrl} is null and ${t.publishedAt} is null`),
  ],
);
