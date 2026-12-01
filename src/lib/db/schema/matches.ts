import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  coaches,
  competitionSeasons,
  competitionStages,
  players,
  stadiums,
  teams,
} from "./core";
import { timestamps } from "./_shared";

export const matchesSchema = pgSchema("matches");

export const matches = matchesSchema.table(
  "matches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    competitionSeasonId: uuid("competition_season_id")
      .notNull()
      .references(() => competitionSeasons.id, { onDelete: "restrict" }),
    stageId: uuid("stage_id").references(() => competitionStages.id, {
      onDelete: "set null",
    }),
    homeTeamId: uuid("home_team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    awayTeamId: uuid("away_team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    stadiumId: uuid("stadium_id").references(() => stadiums.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("scheduled"),
    kickoffAt: timestamp("kickoff_at", { withTimezone: true }),
    kickoffPrecision: text("kickoff_precision").default("exact"),
    matchday: smallint("matchday"),
    roundName: text("round_name"),
    isNeutralVenue: boolean("is_neutral_venue").default(false).notNull(),
    attendance: integer("attendance"),
    contentHash: text("content_hash"),
    ...timestamps,
  },
  (t) => [
    index("matches_kickoff_status_idx").on(t.kickoffAt, t.status),
    index("matches_competition_season_idx").on(t.competitionSeasonId, t.kickoffAt),
    index("matches_home_team_idx").on(t.homeTeamId, t.kickoffAt),
    index("matches_away_team_idx").on(t.awayTeamId, t.kickoffAt),
    index("matches_status_live_idx").on(t.status).where(sql`${t.status} IN ('live', 'scheduled')`),
    check(
      "matches_status_check",
      sql`${t.status} IN ('scheduled','live','finished','postponed','suspended','abandoned','cancelled','awarded')`,
    ),
    check("matches_teams_distinct_check", sql`${t.homeTeamId} <> ${t.awayTeamId}`),
  ],
);

export const matchScores = matchesSchema.table("match_scores", {
  matchId: uuid("match_id")
    .primaryKey()
    .references(() => matches.id, { onDelete: "cascade" }),
  homeScoreFt: smallint("home_score_ft"),
  awayScoreFt: smallint("away_score_ft"),
  homeScoreHt: smallint("home_score_ht"),
  awayScoreHt: smallint("away_score_ht"),
  homeScoreEt: smallint("home_score_et"),
  awayScoreEt: smallint("away_score_et"),
  homeScorePen: smallint("home_score_pen"),
  awayScorePen: smallint("away_score_pen"),
  winnerTeamId: uuid("winner_team_id").references(() => teams.id, {
    onDelete: "set null",
  }),
  ...timestamps,
});

export const matchStatusHistory = matchesSchema.table(
  "match_status_history",
  {
    id: bigint("id", { mode: "bigint" }).generatedAlwaysAsIdentity().primaryKey(),
    matchId: uuid("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    changedAt: timestamp("changed_at", { withTimezone: true }).defaultNow().notNull(),
    note: text("note"),
  },
  (t) => [index("match_status_history_match_idx").on(t.matchId, t.changedAt)],
);

export const matchEvents = matchesSchema.table(
  "match_events",
  {
    id: bigint("id", { mode: "bigint" }).generatedAlwaysAsIdentity().primaryKey(),
    matchId: uuid("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    eventKey: text("event_key").notNull(),
    sequence: integer("sequence").notNull(),
    eventType: text("event_type").notNull(),
    period: text("period"),
    minute: smallint("minute"),
    extraMinute: smallint("extra_minute"),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    playerId: uuid("player_id").references(() => players.id, { onDelete: "set null" }),
    secondaryPlayerId: uuid("secondary_player_id").references(() => players.id, {
      onDelete: "set null",
    }),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("match_events_match_key_unique").on(t.matchId, t.eventKey),
    index("match_events_match_seq_idx").on(t.matchId, t.sequence),
    index("match_events_player_idx").on(t.playerId),
  ],
);

export const matchLineups = matchesSchema.table(
  "match_lineups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    matchId: uuid("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    formation: text("formation"),
    isConfirmed: boolean("is_confirmed").default(false).notNull(),
    isPredicted: boolean("is_predicted").default(false).notNull(),
    coachId: uuid("coach_id").references(() => coaches.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("match_lineups_match_team_unique").on(t.matchId, t.teamId),
    index("match_lineups_match_idx").on(t.matchId),
  ],
);

export const matchLineupPlayers = matchesSchema.table(
  "match_lineup_players",
  {
    id: bigint("id", { mode: "bigint" }).generatedAlwaysAsIdentity().primaryKey(),
    lineupId: uuid("lineup_id")
      .notNull()
      .references(() => matchLineups.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "restrict" }),
    isStarter: boolean("is_starter").notNull(),
    shirtNumber: smallint("shirt_number"),
    positionCode: text("position_code"),
    gridX: smallint("grid_x"),
    gridY: smallint("grid_y"),
    sortOrder: integer("sort_order").default(0).notNull(),
  },
  (t) => [
    uniqueIndex("match_lineup_players_unique").on(t.lineupId, t.playerId),
    index("match_lineup_players_player_idx").on(t.playerId),
  ],
);

export const matchOfficials = matchesSchema.table(
  "match_officials",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    matchId: uuid("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    name: text("name").notNull(),
    countryId: uuid("country_id"),
    ...timestamps,
  },
  (t) => [index("match_officials_match_idx").on(t.matchId)],
);

export const matchCoverage = matchesSchema.table("match_coverage", {
  matchId: uuid("match_id")
    .primaryKey()
    .references(() => matches.id, { onDelete: "cascade" }),
  hasEvents: boolean("has_events").default(false).notNull(),
  hasLineups: boolean("has_lineups").default(false).notNull(),
  hasTeamStats: boolean("has_team_stats").default(false).notNull(),
  hasPlayerStats: boolean("has_player_stats").default(false).notNull(),
  eventsSource: text("events_source"),
  lineupsSource: text("lineups_source"),
  statsSource: text("stats_source"),
  ...timestamps,
});
