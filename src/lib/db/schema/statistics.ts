import {
  bigint,
  boolean,
  index,
  integer,
  numeric,
  pgSchema,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  coaches,
  competitionSeasons,
  competitionStages,
  players,
  teams,
} from "./core";
import { matches } from "./matches";
import { timestamps } from "./_shared";

export const statisticsSchema = pgSchema("statistics");

export const statisticDefinitions = statisticsSchema.table(
  "statistic_definitions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    unit: text("unit"),
    entityScope: text("entity_scope").notNull(),
    sourceKind: text("source_kind").notNull().default("provider"),
    ...timestamps,
  },
  (t) => [uniqueIndex("statistic_definitions_code_unique").on(t.code)],
);

export const teamMatchStatistics = statisticsSchema.table(
  "team_match_statistics",
  {
    id: bigint("id", { mode: "bigint" }).generatedAlwaysAsIdentity().primaryKey(),
    matchId: uuid("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    possessionPct: numeric("possession_pct", { precision: 5, scale: 2 }),
    shots: smallint("shots"),
    shotsOnTarget: smallint("shots_on_target"),
    passes: integer("passes"),
    passAccuracyPct: numeric("pass_accuracy_pct", { precision: 5, scale: 2 }),
    corners: smallint("corners"),
    fouls: smallint("fouls"),
    yellowCards: smallint("yellow_cards"),
    redCards: smallint("red_cards"),
    offsides: smallint("offsides"),
    expectedGoals: numeric("expected_goals", { precision: 6, scale: 3 }),
    sourceKind: text("source_kind").notNull().default("provider"),
    contentHash: text("content_hash"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("team_match_statistics_unique").on(t.matchId, t.teamId),
    index("team_match_statistics_team_idx").on(t.teamId),
  ],
);

export const playerMatchStatistics = statisticsSchema.table(
  "player_match_statistics",
  {
    id: bigint("id", { mode: "bigint" }).generatedAlwaysAsIdentity().primaryKey(),
    matchId: uuid("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "restrict" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    minutesPlayed: smallint("minutes_played"),
    started: boolean("started"),
    goals: smallint("goals"),
    assists: smallint("assists"),
    shots: smallint("shots"),
    shotsOnTarget: smallint("shots_on_target"),
    passes: integer("passes"),
    passAccuracyPct: numeric("pass_accuracy_pct", { precision: 5, scale: 2 }),
    tackles: smallint("tackles"),
    interceptions: smallint("interceptions"),
    saves: smallint("saves"),
    yellowCards: smallint("yellow_cards"),
    redCards: smallint("red_cards"),
    rating: numeric("rating", { precision: 4, scale: 2 }),
    expectedGoals: numeric("expected_goals", { precision: 6, scale: 3 }),
    sourceKind: text("source_kind").notNull().default("provider"),
    contentHash: text("content_hash"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("player_match_statistics_unique").on(t.matchId, t.playerId),
    index("player_match_statistics_player_idx").on(t.playerId),
    index("player_match_statistics_team_idx").on(t.teamId),
  ],
);

export const teamSeasonStatistics = statisticsSchema.table(
  "team_season_statistics",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    competitionSeasonId: uuid("competition_season_id")
      .notNull()
      .references(() => competitionSeasons.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    matchesPlayed: smallint("matches_played"),
    wins: smallint("wins"),
    draws: smallint("draws"),
    losses: smallint("losses"),
    goalsFor: smallint("goals_for"),
    goalsAgainst: smallint("goals_against"),
    cleanSheets: smallint("clean_sheets"),
    sourceKind: text("source_kind").notNull().default("calculated"),
    contentHash: text("content_hash"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("team_season_statistics_unique").on(t.competitionSeasonId, t.teamId),
    index("team_season_statistics_team_idx").on(t.teamId),
  ],
);

export const playerSeasonStatistics = statisticsSchema.table(
  "player_season_statistics",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    competitionSeasonId: uuid("competition_season_id")
      .notNull()
      .references(() => competitionSeasons.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "restrict" }),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    appearances: smallint("appearances"),
    starts: smallint("starts"),
    minutesPlayed: integer("minutes_played"),
    goals: smallint("goals"),
    assists: smallint("assists"),
    shots: integer("shots"),
    shotsOnTarget: integer("shots_on_target"),
    yellowCards: smallint("yellow_cards"),
    redCards: smallint("red_cards"),
    cleanSheets: smallint("clean_sheets"),
    expectedGoals: numeric("expected_goals", { precision: 8, scale: 3 }),
    sourceKind: text("source_kind").notNull().default("provider"),
    contentHash: text("content_hash"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("player_season_statistics_unique").on(
      t.competitionSeasonId,
      t.playerId,
      t.teamId,
    ),
    index("player_season_statistics_player_idx").on(t.playerId),
  ],
);

export const coachSeasonStatistics = statisticsSchema.table(
  "coach_season_statistics",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    competitionSeasonId: uuid("competition_season_id")
      .notNull()
      .references(() => competitionSeasons.id, { onDelete: "cascade" }),
    coachId: uuid("coach_id")
      .notNull()
      .references(() => coaches.id, { onDelete: "restrict" }),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    matches: smallint("matches"),
    wins: smallint("wins"),
    draws: smallint("draws"),
    losses: smallint("losses"),
    sourceKind: text("source_kind").notNull().default("calculated"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("coach_season_statistics_unique").on(
      t.competitionSeasonId,
      t.coachId,
      t.teamId,
    ),
  ],
);

export const standings = statisticsSchema.table(
  "standings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    competitionSeasonId: uuid("competition_season_id")
      .notNull()
      .references(() => competitionSeasons.id, { onDelete: "cascade" }),
    stageId: uuid("stage_id").references(() => competitionStages.id, {
      onDelete: "set null",
    }),
    scope: text("scope").notNull().default("overall"),
    name: text("name"),
    ...timestamps,
  },
  (t) => [
    index("standings_competition_season_idx").on(t.competitionSeasonId, t.stageId),
  ],
);

export const standingRows = statisticsSchema.table(
  "standing_rows",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    standingsId: uuid("standings_id")
      .notNull()
      .references(() => standings.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    rank: smallint("rank"),
    played: smallint("played"),
    won: smallint("won"),
    drawn: smallint("drawn"),
    lost: smallint("lost"),
    goalsFor: smallint("goals_for"),
    goalsAgainst: smallint("goals_against"),
    goalDifference: smallint("goal_difference"),
    points: smallint("points"),
    pointsDeduction: smallint("points_deduction").default(0),
    form: text("form"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("standing_rows_unique").on(t.standingsId, t.teamId),
    index("standing_rows_rank_idx").on(t.standingsId, t.rank),
  ],
);

export const rankings = statisticsSchema.table(
  "rankings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    competitionSeasonId: uuid("competition_season_id")
      .notNull()
      .references(() => competitionSeasons.id, { onDelete: "cascade" }),
    rankingType: text("ranking_type").notNull(),
    name: text("name").notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("rankings_unique").on(t.competitionSeasonId, t.rankingType),
  ],
);

export const rankingEntries = statisticsSchema.table(
  "ranking_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rankingId: uuid("ranking_id")
      .notNull()
      .references(() => rankings.id, { onDelete: "cascade" }),
    rank: smallint("rank").notNull(),
    playerId: uuid("player_id").references(() => players.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "cascade" }),
    value: numeric("value", { precision: 12, scale: 3 }),
    ...timestamps,
  },
  (t) => [index("ranking_entries_ranking_idx").on(t.rankingId, t.rank)],
);
