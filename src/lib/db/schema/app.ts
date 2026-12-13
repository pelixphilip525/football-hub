import {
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
import { sql } from "drizzle-orm";
import { competitions, coaches, players, stadiums, teams } from "./core";
import { matches } from "./matches";
import { timestamps } from "./_shared";

export const appSchema = pgSchema("app");

/** Neon-side profile keyed by Supabase user id — extended additively in Phase 3. */
export const userProfiles = appSchema.table(
  "user_profiles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    supabaseUserId: text("supabase_user_id").notNull(),
    displayName: text("display_name"),
    locale: text("locale"),
    timezone: text("timezone"),
    avatarMediaId: uuid("avatar_media_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("user_profiles_supabase_user_id_unique").on(t.supabaseUserId)],
);

export const userPreferences = appSchema.table("user_preferences", {
  userProfileId: uuid("user_profile_id")
    .primaryKey()
    .references(() => userProfiles.id, { onDelete: "cascade" }),
  theme: text("theme").default("system"),
  preferredCompetitionIds: jsonb("preferred_competition_ids").$type<string[]>(),
  settingsJson: jsonb("settings_json").$type<Record<string, unknown>>(),
  ...timestamps,
});

export const userFavorites = appSchema.table(
  "user_favorites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userProfileId: uuid("user_profile_id")
      .notNull()
      .references(() => userProfiles.id, { onDelete: "cascade" }),
    favoriteType: text("favorite_type").notNull(),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").references(() => players.id, { onDelete: "cascade" }),
    competitionId: uuid("competition_id").references(() => competitions.id, {
      onDelete: "cascade",
    }),
    matchId: uuid("match_id").references(() => matches.id, { onDelete: "cascade" }),
    coachId: uuid("coach_id").references(() => coaches.id, { onDelete: "cascade" }),
    stadiumId: uuid("stadium_id").references(() => stadiums.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [
    index("user_favorites_user_type_idx").on(t.userProfileId, t.favoriteType),
    uniqueIndex("user_favorites_team_unique").on(t.userProfileId, t.teamId),
    uniqueIndex("user_favorites_player_unique").on(t.userProfileId, t.playerId),
    uniqueIndex("user_favorites_competition_unique").on(t.userProfileId, t.competitionId),
    uniqueIndex("user_favorites_match_unique").on(t.userProfileId, t.matchId),
    uniqueIndex("user_favorites_coach_unique").on(t.userProfileId, t.coachId),
    uniqueIndex("user_favorites_stadium_unique").on(t.userProfileId, t.stadiumId),
    check(
      "user_favorites_one_entity_check",
      sql`(((${t.teamId} is not null)::int + (${t.playerId} is not null)::int + (${t.competitionId} is not null)::int + (${t.matchId} is not null)::int + (${t.coachId} is not null)::int + (${t.stadiumId} is not null)::int) = 1)`,
    ),
  ],
);

export const dreamXiSquads = appSchema.table(
  "dream_xi_squads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userProfileId: uuid("user_profile_id")
      .notNull()
      .references(() => userProfiles.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    formation: text("formation"),
    isPublic: boolean("is_public").default(false).notNull(),
    ...timestamps,
  },
  (t) => [index("dream_xi_squads_user_idx").on(t.userProfileId)],
);

export const dreamXiPicks = appSchema.table(
  "dream_xi_picks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    squadId: uuid("squad_id")
      .notNull()
      .references(() => dreamXiSquads.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "restrict" }),
    slot: text("slot").notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
  },
  (t) => [
    uniqueIndex("dream_xi_picks_squad_player_unique").on(t.squadId, t.playerId),
    uniqueIndex("dream_xi_picks_squad_slot_unique").on(t.squadId, t.slot),
  ],
);

export const notificationPreferences = appSchema.table("notification_preferences", {
  userProfileId: uuid("user_profile_id")
    .primaryKey()
    .references(() => userProfiles.id, { onDelete: "cascade" }),
  matchKickoff: boolean("match_kickoff").default(true).notNull(),
  goals: boolean("goals").default(true).notNull(),
  transfers: boolean("transfers").default(false).notNull(),
  news: boolean("news").default(false).notNull(),
  quietHoursStart: smallint("quiet_hours_start"),
  quietHoursEnd: smallint("quiet_hours_end"),
  ...timestamps,
});
