-- Phase 3 football schema (additive).
-- Does NOT modify 0000_phase2_schemas.sql.
-- Safe for databases that already have Phase 2 foundation tables.
-- Review before apply. Do not use drizzle-kit push.

-- Extend Phase 2 tables (additive columns only)
ALTER TABLE "core"."entity_registry" ADD COLUMN IF NOT EXISTS "slug" text;
ALTER TABLE "core"."entity_registry" ADD COLUMN IF NOT EXISTS "display_name" text;
ALTER TABLE "core"."entity_registry" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'active' NOT NULL;
ALTER TABLE "core"."entity_registry" ADD COLUMN IF NOT EXISTS "merged_into_id" uuid;
ALTER TABLE "core"."entity_registry" ADD COLUMN IF NOT EXISTS "metadata" jsonb;

ALTER TABLE "ingestion"."sync_checkpoints" ADD COLUMN IF NOT EXISTS "coverage_json" jsonb;
ALTER TABLE "ingestion"."sync_checkpoints" ADD COLUMN IF NOT EXISTS "last_success_at" timestamp with time zone;

ALTER TABLE "system"."infrastructure_meta" ADD COLUMN IF NOT EXISTS "value_json" jsonb;

ALTER TABLE "app"."user_profiles" ADD COLUMN IF NOT EXISTS "locale" text;
ALTER TABLE "app"."user_profiles" ADD COLUMN IF NOT EXISTS "timezone" text;
ALTER TABLE "app"."user_profiles" ADD COLUMN IF NOT EXISTS "avatar_media_id" uuid;

--> statement-breakpoint

CREATE SCHEMA IF NOT EXISTS "core";
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS "matches";
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS "statistics";
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS "history";
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS "ingestion";
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS "system";
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS "app";
--> statement-breakpoint
CREATE TABLE "core"."club_profiles" (
	"team_id" uuid PRIMARY KEY NOT NULL,
	"city" text,
	"venue_stadium_id" uuid,
	"website_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."coach_appointments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"role" text DEFAULT 'head_coach' NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."coach_nationalities" (
	"coach_id" uuid NOT NULL,
	"country_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	CONSTRAINT "coach_nationalities_coach_id_country_id_pk" PRIMARY KEY("coach_id","country_id")
);
--> statement-breakpoint
CREATE TABLE "core"."coaches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"full_name" text NOT NULL,
	"display_name" text NOT NULL,
	"date_of_birth" date,
	"status" text DEFAULT 'active' NOT NULL,
	"is_archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."competition_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stage_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."competition_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competition_season_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"group_id" uuid,
	"seed" smallint,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."competition_seasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competition_id" uuid NOT NULL,
	"season_id" uuid NOT NULL,
	"name" text,
	"start_date" date,
	"end_date" date,
	"is_current" boolean DEFAULT false NOT NULL,
	"rules_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."competition_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competition_season_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"stage_type" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."competitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"short_name" text,
	"competition_type" text NOT NULL,
	"format" text,
	"country_id" uuid,
	"confederation_id" uuid,
	"gender" text DEFAULT 'male',
	"tier" smallint,
	"is_featured" boolean DEFAULT false NOT NULL,
	"is_archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."confederations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "confederations_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "core"."countries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"iso2" text NOT NULL,
	"iso3" text,
	"name" text NOT NULL,
	"official_name" text,
	"region_id" uuid,
	"confederation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."entity_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_id" uuid NOT NULL,
	"media_asset_id" uuid NOT NULL,
	"role" text DEFAULT 'primary' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."media_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bucket_kind" text NOT NULL,
	"object_key" text NOT NULL,
	"media_category" text NOT NULL,
	"mime_type" text,
	"byte_size" integer,
	"width" integer,
	"height" integer,
	"content_hash" text,
	"source_url" text,
	"license" text,
	"attribution" text,
	"source_provider" text,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."national_team_profiles" (
	"team_id" uuid PRIMARY KEY NOT NULL,
	"fifa_code" text,
	"association_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."player_nationalities" (
	"player_id" uuid NOT NULL,
	"country_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	CONSTRAINT "player_nationalities_player_id_country_id_pk" PRIMARY KEY("player_id","country_id")
);
--> statement-breakpoint
CREATE TABLE "core"."player_positions" (
	"player_id" uuid NOT NULL,
	"position_code" text NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	CONSTRAINT "player_positions_player_id_position_code_pk" PRIMARY KEY("player_id","position_code")
);
--> statement-breakpoint
CREATE TABLE "core"."player_season_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"competition_season_id" uuid,
	"shirt_number" smallint,
	"role" text DEFAULT 'player',
	"start_date" date NOT NULL,
	"end_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."players" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"full_name" text NOT NULL,
	"display_name" text NOT NULL,
	"date_of_birth" date,
	"place_of_birth" text,
	"height_cm" smallint,
	"weight_kg" smallint,
	"preferred_foot" text,
	"status" text DEFAULT 'active' NOT NULL,
	"is_archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."regions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "regions_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "core"."seasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"start_year" smallint NOT NULL,
	"end_year" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."stadium_names" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stadium_id" uuid NOT NULL,
	"name" text NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."stadiums" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"city" text,
	"country_id" uuid,
	"capacity" integer,
	"opened_date" date,
	"latitude" double precision,
	"longitude" double precision,
	"is_archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."team_names" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_type" text DEFAULT 'alias' NOT NULL,
	"language_code" text,
	"valid_from" date,
	"valid_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."team_stadiums" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"stadium_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."teams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_id" uuid NOT NULL,
	"team_kind" text NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"short_name" text,
	"country_id" uuid,
	"confederation_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"founded_date" date,
	"is_archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teams_kind_check" CHECK ("core"."teams"."team_kind" IN ('club', 'national'))
);
--> statement-breakpoint
CREATE TABLE "matches"."match_coverage" (
	"match_id" uuid PRIMARY KEY NOT NULL,
	"has_events" boolean DEFAULT false NOT NULL,
	"has_lineups" boolean DEFAULT false NOT NULL,
	"has_team_stats" boolean DEFAULT false NOT NULL,
	"has_player_stats" boolean DEFAULT false NOT NULL,
	"events_source" text,
	"lineups_source" text,
	"stats_source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "matches"."match_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "matches"."match_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"match_id" uuid NOT NULL,
	"event_key" text NOT NULL,
	"sequence" integer NOT NULL,
	"event_type" text NOT NULL,
	"period" text,
	"minute" smallint,
	"extra_minute" smallint,
	"team_id" uuid,
	"player_id" uuid,
	"secondary_player_id" uuid,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "matches"."match_lineup_players" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "matches"."match_lineup_players_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"lineup_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"is_starter" boolean NOT NULL,
	"shirt_number" smallint,
	"position_code" text,
	"grid_x" smallint,
	"grid_y" smallint,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "matches"."match_lineups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"formation" text,
	"is_confirmed" boolean DEFAULT false NOT NULL,
	"is_predicted" boolean DEFAULT false NOT NULL,
	"coach_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "matches"."match_officials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"role" text NOT NULL,
	"name" text NOT NULL,
	"country_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "matches"."match_scores" (
	"match_id" uuid PRIMARY KEY NOT NULL,
	"home_score_ft" smallint,
	"away_score_ft" smallint,
	"home_score_ht" smallint,
	"away_score_ht" smallint,
	"home_score_et" smallint,
	"away_score_et" smallint,
	"home_score_pen" smallint,
	"away_score_pen" smallint,
	"winner_team_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "matches"."match_status_history" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "matches"."match_status_history_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"match_id" uuid NOT NULL,
	"status" text NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "matches"."matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competition_season_id" uuid NOT NULL,
	"stage_id" uuid,
	"home_team_id" uuid NOT NULL,
	"away_team_id" uuid NOT NULL,
	"stadium_id" uuid,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"kickoff_at" timestamp with time zone,
	"kickoff_precision" text DEFAULT 'exact',
	"matchday" smallint,
	"round_name" text,
	"is_neutral_venue" boolean DEFAULT false NOT NULL,
	"attendance" integer,
	"content_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "matches_status_check" CHECK ("matches"."matches"."status" IN ('scheduled','live','finished','postponed','suspended','abandoned','cancelled','awarded')),
	CONSTRAINT "matches_teams_distinct_check" CHECK ("matches"."matches"."home_team_id" <> "matches"."matches"."away_team_id")
);
--> statement-breakpoint
CREATE TABLE "statistics"."coach_season_statistics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competition_season_id" uuid NOT NULL,
	"coach_id" uuid NOT NULL,
	"team_id" uuid,
	"matches" smallint,
	"wins" smallint,
	"draws" smallint,
	"losses" smallint,
	"source_kind" text DEFAULT 'calculated' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "statistics"."player_match_statistics" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "statistics"."player_match_statistics_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"match_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"minutes_played" smallint,
	"started" boolean,
	"goals" smallint,
	"assists" smallint,
	"shots" smallint,
	"shots_on_target" smallint,
	"passes" integer,
	"pass_accuracy_pct" numeric(5, 2),
	"tackles" smallint,
	"interceptions" smallint,
	"saves" smallint,
	"yellow_cards" smallint,
	"red_cards" smallint,
	"rating" numeric(4, 2),
	"expected_goals" numeric(6, 3),
	"source_kind" text DEFAULT 'provider' NOT NULL,
	"content_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "statistics"."player_season_statistics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competition_season_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"team_id" uuid,
	"appearances" smallint,
	"starts" smallint,
	"minutes_played" integer,
	"goals" smallint,
	"assists" smallint,
	"shots" integer,
	"shots_on_target" integer,
	"yellow_cards" smallint,
	"red_cards" smallint,
	"clean_sheets" smallint,
	"expected_goals" numeric(8, 3),
	"source_kind" text DEFAULT 'provider' NOT NULL,
	"content_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "statistics"."ranking_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ranking_id" uuid NOT NULL,
	"rank" smallint NOT NULL,
	"player_id" uuid,
	"team_id" uuid,
	"value" numeric(12, 3),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "statistics"."rankings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competition_season_id" uuid NOT NULL,
	"ranking_type" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "statistics"."standing_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"standings_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"rank" smallint,
	"played" smallint,
	"won" smallint,
	"drawn" smallint,
	"lost" smallint,
	"goals_for" smallint,
	"goals_against" smallint,
	"goal_difference" smallint,
	"points" smallint,
	"points_deduction" smallint DEFAULT 0,
	"form" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "statistics"."standings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competition_season_id" uuid NOT NULL,
	"stage_id" uuid,
	"scope" text DEFAULT 'overall' NOT NULL,
	"name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "statistics"."statistic_definitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"unit" text,
	"entity_scope" text NOT NULL,
	"source_kind" text DEFAULT 'provider' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "statistics"."team_match_statistics" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "statistics"."team_match_statistics_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"match_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"possession_pct" numeric(5, 2),
	"shots" smallint,
	"shots_on_target" smallint,
	"passes" integer,
	"pass_accuracy_pct" numeric(5, 2),
	"corners" smallint,
	"fouls" smallint,
	"yellow_cards" smallint,
	"red_cards" smallint,
	"offsides" smallint,
	"expected_goals" numeric(6, 3),
	"source_kind" text DEFAULT 'provider' NOT NULL,
	"content_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "statistics"."team_season_statistics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competition_season_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"matches_played" smallint,
	"wins" smallint,
	"draws" smallint,
	"losses" smallint,
	"goals_for" smallint,
	"goals_against" smallint,
	"clean_sheets" smallint,
	"source_kind" text DEFAULT 'calculated' NOT NULL,
	"content_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "history"."award_winners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"award_id" uuid NOT NULL,
	"competition_season_id" uuid,
	"player_id" uuid,
	"team_id" uuid,
	"year" smallint,
	"source_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "history"."awards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"award_scope" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "history"."competition_champions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competition_season_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"source_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "history"."historical_milestones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" uuid,
	"title" text NOT NULL,
	"occurred_on" date,
	"description" text,
	"source_ref" text,
	"confidence" text DEFAULT 'medium',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "history"."rivalries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_a_id" uuid NOT NULL,
	"team_b_id" uuid NOT NULL,
	"name" text,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "history"."team_achievements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"trophy_id" uuid,
	"competition_season_id" uuid,
	"title" text NOT NULL,
	"achieved_on" date,
	"source_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "history"."transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"from_team_id" uuid,
	"to_team_id" uuid,
	"transfer_type" text NOT NULL,
	"announced_date" date,
	"effective_date" date,
	"fee_amount" numeric(14, 2),
	"fee_currency" text,
	"fee_undisclosed" boolean DEFAULT false NOT NULL,
	"confidence" text DEFAULT 'medium',
	"source_ref" text,
	"content_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "history"."trophies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"competition_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trophies_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "ingestion"."data_conflicts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_kind" text NOT NULL,
	"canonical_entity_id" uuid,
	"field_name" text,
	"status" text DEFAULT 'open' NOT NULL,
	"left_provider" text,
	"right_provider" text,
	"left_value" jsonb,
	"right_value" jsonb,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingestion"."entity_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"canonical_entity_id" uuid NOT NULL,
	"alias" text NOT NULL,
	"alias_normalized" text NOT NULL,
	"language_code" text,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingestion"."entity_merges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_kind" text NOT NULL,
	"surviving_entity_id" uuid NOT NULL,
	"merged_entity_id" uuid NOT NULL,
	"reason" text,
	"is_reversed" boolean DEFAULT false NOT NULL,
	"reversed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingestion"."external_entity_ids" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_code" text NOT NULL,
	"entity_kind" text NOT NULL,
	"external_id" text NOT NULL,
	"canonical_entity_id" uuid NOT NULL,
	"confidence" text DEFAULT 'high',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingestion"."import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_code" text NOT NULL,
	"workload" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"records_in" integer DEFAULT 0,
	"records_upserted" integer DEFAULT 0,
	"records_unchanged" integer DEFAULT 0,
	"records_failed" integer DEFAULT 0,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingestion"."import_errors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"error_code" text,
	"message" text NOT NULL,
	"record_ref" text,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingestion"."provider_coverage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_code" text NOT NULL,
	"competition_external_id" text,
	"season_label" text,
	"category" text NOT NULL,
	"is_available" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingestion"."providers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"display_name" text NOT NULL,
	"website_url" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingestion"."source_provenance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"canonical_entity_id" uuid,
	"record_kind" text NOT NULL,
	"record_id" text NOT NULL,
	"provider_code" text NOT NULL,
	"fetched_at" timestamp with time zone,
	"content_hash" text,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system"."api_credential_refs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_code" text NOT NULL,
	"secret_env_var" text NOT NULL,
	"quota_group_id" uuid NOT NULL,
	"label" text,
	"health" text DEFAULT 'unknown' NOT NULL,
	"priority_weight" integer DEFAULT 100 NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system"."api_quota_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_code" text NOT NULL,
	"name" text NOT NULL,
	"shared_allowance" boolean DEFAULT true NOT NULL,
	"daily_limit" integer,
	"minute_limit" integer,
	"reset_timezone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system"."api_usage_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quota_group_id" uuid NOT NULL,
	"usage_date" text NOT NULL,
	"reserved_count" integer DEFAULT 0 NOT NULL,
	"confirmed_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system"."distributed_locks" (
	"lock_key" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system"."job_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"error_message" text,
	"metrics_json" jsonb
);
--> statement-breakpoint
CREATE TABLE "system"."rate_limit_windows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quota_group_id" uuid NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_seconds" integer DEFAULT 60 NOT NULL,
	"request_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system"."storage_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"measured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"database_bytes" integer,
	"r2_media_bytes" integer,
	"r2_history_bytes" integer,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "system"."sync_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_key" text NOT NULL,
	"workload" text NOT NULL,
	"status" text DEFAULT 'idle' NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"next_run_at" timestamp with time zone,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"idempotency_key" text,
	"checkpoint_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system"."system_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"level" text NOT NULL,
	"category" text NOT NULL,
	"message" text NOT NULL,
	"context_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."dream_xi_picks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"squad_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."dream_xi_squads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_profile_id" uuid NOT NULL,
	"name" text NOT NULL,
	"formation" text,
	"is_public" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."notification_preferences" (
	"user_profile_id" uuid PRIMARY KEY NOT NULL,
	"match_kickoff" boolean DEFAULT true NOT NULL,
	"goals" boolean DEFAULT true NOT NULL,
	"transfers" boolean DEFAULT false NOT NULL,
	"news" boolean DEFAULT false NOT NULL,
	"quiet_hours_start" smallint,
	"quiet_hours_end" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."user_favorites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_profile_id" uuid NOT NULL,
	"favorite_type" text NOT NULL,
	"team_id" uuid,
	"player_id" uuid,
	"competition_id" uuid,
	"match_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."user_preferences" (
	"user_profile_id" uuid PRIMARY KEY NOT NULL,
	"theme" text DEFAULT 'system',
	"preferred_competition_ids" jsonb,
	"settings_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "core"."club_profiles" ADD CONSTRAINT "club_profiles_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."club_profiles" ADD CONSTRAINT "club_profiles_venue_stadium_id_stadiums_id_fk" FOREIGN KEY ("venue_stadium_id") REFERENCES "core"."stadiums"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."coach_appointments" ADD CONSTRAINT "coach_appointments_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "core"."coaches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."coach_appointments" ADD CONSTRAINT "coach_appointments_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."coach_nationalities" ADD CONSTRAINT "coach_nationalities_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "core"."coaches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."coach_nationalities" ADD CONSTRAINT "coach_nationalities_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "core"."countries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."coaches" ADD CONSTRAINT "coaches_entity_id_entity_registry_id_fk" FOREIGN KEY ("entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competition_groups" ADD CONSTRAINT "competition_groups_stage_id_competition_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "core"."competition_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competition_participants" ADD CONSTRAINT "competition_participants_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competition_participants" ADD CONSTRAINT "competition_participants_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competition_participants" ADD CONSTRAINT "competition_participants_group_id_competition_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "core"."competition_groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competition_seasons" ADD CONSTRAINT "competition_seasons_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "core"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competition_seasons" ADD CONSTRAINT "competition_seasons_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "core"."seasons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competition_stages" ADD CONSTRAINT "competition_stages_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competitions" ADD CONSTRAINT "competitions_entity_id_entity_registry_id_fk" FOREIGN KEY ("entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competitions" ADD CONSTRAINT "competitions_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "core"."countries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competitions" ADD CONSTRAINT "competitions_confederation_id_confederations_id_fk" FOREIGN KEY ("confederation_id") REFERENCES "core"."confederations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."countries" ADD CONSTRAINT "countries_region_id_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "core"."regions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."countries" ADD CONSTRAINT "countries_confederation_id_confederations_id_fk" FOREIGN KEY ("confederation_id") REFERENCES "core"."confederations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."entity_media" ADD CONSTRAINT "entity_media_entity_id_entity_registry_id_fk" FOREIGN KEY ("entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."entity_media" ADD CONSTRAINT "entity_media_media_asset_id_media_assets_id_fk" FOREIGN KEY ("media_asset_id") REFERENCES "core"."media_assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."national_team_profiles" ADD CONSTRAINT "national_team_profiles_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."player_nationalities" ADD CONSTRAINT "player_nationalities_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."player_nationalities" ADD CONSTRAINT "player_nationalities_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "core"."countries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."player_positions" ADD CONSTRAINT "player_positions_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."player_season_memberships" ADD CONSTRAINT "player_season_memberships_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."player_season_memberships" ADD CONSTRAINT "player_season_memberships_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."player_season_memberships" ADD CONSTRAINT "player_season_memberships_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."players" ADD CONSTRAINT "players_entity_id_entity_registry_id_fk" FOREIGN KEY ("entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."stadium_names" ADD CONSTRAINT "stadium_names_stadium_id_stadiums_id_fk" FOREIGN KEY ("stadium_id") REFERENCES "core"."stadiums"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."stadiums" ADD CONSTRAINT "stadiums_entity_id_entity_registry_id_fk" FOREIGN KEY ("entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."stadiums" ADD CONSTRAINT "stadiums_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "core"."countries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."team_names" ADD CONSTRAINT "team_names_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."team_stadiums" ADD CONSTRAINT "team_stadiums_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."team_stadiums" ADD CONSTRAINT "team_stadiums_stadium_id_stadiums_id_fk" FOREIGN KEY ("stadium_id") REFERENCES "core"."stadiums"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."teams" ADD CONSTRAINT "teams_entity_id_entity_registry_id_fk" FOREIGN KEY ("entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."teams" ADD CONSTRAINT "teams_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "core"."countries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."teams" ADD CONSTRAINT "teams_confederation_id_confederations_id_fk" FOREIGN KEY ("confederation_id") REFERENCES "core"."confederations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_coverage" ADD CONSTRAINT "match_coverage_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "matches"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_events" ADD CONSTRAINT "match_events_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "matches"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_events" ADD CONSTRAINT "match_events_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_events" ADD CONSTRAINT "match_events_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_events" ADD CONSTRAINT "match_events_secondary_player_id_players_id_fk" FOREIGN KEY ("secondary_player_id") REFERENCES "core"."players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_lineup_players" ADD CONSTRAINT "match_lineup_players_lineup_id_match_lineups_id_fk" FOREIGN KEY ("lineup_id") REFERENCES "matches"."match_lineups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_lineup_players" ADD CONSTRAINT "match_lineup_players_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_lineups" ADD CONSTRAINT "match_lineups_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "matches"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_lineups" ADD CONSTRAINT "match_lineups_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_lineups" ADD CONSTRAINT "match_lineups_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "core"."coaches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_officials" ADD CONSTRAINT "match_officials_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "matches"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_scores" ADD CONSTRAINT "match_scores_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "matches"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_scores" ADD CONSTRAINT "match_scores_winner_team_id_teams_id_fk" FOREIGN KEY ("winner_team_id") REFERENCES "core"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."match_status_history" ADD CONSTRAINT "match_status_history_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "matches"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."matches" ADD CONSTRAINT "matches_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."matches" ADD CONSTRAINT "matches_stage_id_competition_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "core"."competition_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."matches" ADD CONSTRAINT "matches_home_team_id_teams_id_fk" FOREIGN KEY ("home_team_id") REFERENCES "core"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."matches" ADD CONSTRAINT "matches_away_team_id_teams_id_fk" FOREIGN KEY ("away_team_id") REFERENCES "core"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches"."matches" ADD CONSTRAINT "matches_stadium_id_stadiums_id_fk" FOREIGN KEY ("stadium_id") REFERENCES "core"."stadiums"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."coach_season_statistics" ADD CONSTRAINT "coach_season_statistics_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."coach_season_statistics" ADD CONSTRAINT "coach_season_statistics_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "core"."coaches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."coach_season_statistics" ADD CONSTRAINT "coach_season_statistics_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."player_match_statistics" ADD CONSTRAINT "player_match_statistics_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "matches"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."player_match_statistics" ADD CONSTRAINT "player_match_statistics_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."player_match_statistics" ADD CONSTRAINT "player_match_statistics_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."player_season_statistics" ADD CONSTRAINT "player_season_statistics_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."player_season_statistics" ADD CONSTRAINT "player_season_statistics_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."player_season_statistics" ADD CONSTRAINT "player_season_statistics_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."ranking_entries" ADD CONSTRAINT "ranking_entries_ranking_id_rankings_id_fk" FOREIGN KEY ("ranking_id") REFERENCES "statistics"."rankings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."ranking_entries" ADD CONSTRAINT "ranking_entries_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."ranking_entries" ADD CONSTRAINT "ranking_entries_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."rankings" ADD CONSTRAINT "rankings_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."standing_rows" ADD CONSTRAINT "standing_rows_standings_id_standings_id_fk" FOREIGN KEY ("standings_id") REFERENCES "statistics"."standings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."standing_rows" ADD CONSTRAINT "standing_rows_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."standings" ADD CONSTRAINT "standings_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."standings" ADD CONSTRAINT "standings_stage_id_competition_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "core"."competition_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."team_match_statistics" ADD CONSTRAINT "team_match_statistics_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "matches"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."team_match_statistics" ADD CONSTRAINT "team_match_statistics_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."team_season_statistics" ADD CONSTRAINT "team_season_statistics_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statistics"."team_season_statistics" ADD CONSTRAINT "team_season_statistics_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."award_winners" ADD CONSTRAINT "award_winners_award_id_awards_id_fk" FOREIGN KEY ("award_id") REFERENCES "history"."awards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."award_winners" ADD CONSTRAINT "award_winners_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."award_winners" ADD CONSTRAINT "award_winners_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."award_winners" ADD CONSTRAINT "award_winners_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."competition_champions" ADD CONSTRAINT "competition_champions_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."competition_champions" ADD CONSTRAINT "competition_champions_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."rivalries" ADD CONSTRAINT "rivalries_team_a_id_teams_id_fk" FOREIGN KEY ("team_a_id") REFERENCES "core"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."rivalries" ADD CONSTRAINT "rivalries_team_b_id_teams_id_fk" FOREIGN KEY ("team_b_id") REFERENCES "core"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."team_achievements" ADD CONSTRAINT "team_achievements_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."team_achievements" ADD CONSTRAINT "team_achievements_trophy_id_trophies_id_fk" FOREIGN KEY ("trophy_id") REFERENCES "history"."trophies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."team_achievements" ADD CONSTRAINT "team_achievements_competition_season_id_competition_seasons_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "core"."competition_seasons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."transfers" ADD CONSTRAINT "transfers_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."transfers" ADD CONSTRAINT "transfers_from_team_id_teams_id_fk" FOREIGN KEY ("from_team_id") REFERENCES "core"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."transfers" ADD CONSTRAINT "transfers_to_team_id_teams_id_fk" FOREIGN KEY ("to_team_id") REFERENCES "core"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history"."trophies" ADD CONSTRAINT "trophies_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "core"."competitions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion"."data_conflicts" ADD CONSTRAINT "data_conflicts_canonical_entity_id_entity_registry_id_fk" FOREIGN KEY ("canonical_entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion"."entity_aliases" ADD CONSTRAINT "entity_aliases_canonical_entity_id_entity_registry_id_fk" FOREIGN KEY ("canonical_entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion"."entity_merges" ADD CONSTRAINT "entity_merges_surviving_entity_id_entity_registry_id_fk" FOREIGN KEY ("surviving_entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion"."entity_merges" ADD CONSTRAINT "entity_merges_merged_entity_id_entity_registry_id_fk" FOREIGN KEY ("merged_entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion"."external_entity_ids" ADD CONSTRAINT "external_entity_ids_canonical_entity_id_entity_registry_id_fk" FOREIGN KEY ("canonical_entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion"."import_errors" ADD CONSTRAINT "import_errors_batch_id_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "ingestion"."import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion"."source_provenance" ADD CONSTRAINT "source_provenance_canonical_entity_id_entity_registry_id_fk" FOREIGN KEY ("canonical_entity_id") REFERENCES "core"."entity_registry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system"."api_credential_refs" ADD CONSTRAINT "api_credential_refs_quota_group_id_api_quota_groups_id_fk" FOREIGN KEY ("quota_group_id") REFERENCES "system"."api_quota_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system"."api_usage_daily" ADD CONSTRAINT "api_usage_daily_quota_group_id_api_quota_groups_id_fk" FOREIGN KEY ("quota_group_id") REFERENCES "system"."api_quota_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system"."job_runs" ADD CONSTRAINT "job_runs_job_id_sync_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "system"."sync_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system"."rate_limit_windows" ADD CONSTRAINT "rate_limit_windows_quota_group_id_api_quota_groups_id_fk" FOREIGN KEY ("quota_group_id") REFERENCES "system"."api_quota_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."dream_xi_picks" ADD CONSTRAINT "dream_xi_picks_squad_id_dream_xi_squads_id_fk" FOREIGN KEY ("squad_id") REFERENCES "app"."dream_xi_squads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."dream_xi_picks" ADD CONSTRAINT "dream_xi_picks_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."dream_xi_squads" ADD CONSTRAINT "dream_xi_squads_user_profile_id_user_profiles_id_fk" FOREIGN KEY ("user_profile_id") REFERENCES "app"."user_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."notification_preferences" ADD CONSTRAINT "notification_preferences_user_profile_id_user_profiles_id_fk" FOREIGN KEY ("user_profile_id") REFERENCES "app"."user_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_favorites" ADD CONSTRAINT "user_favorites_user_profile_id_user_profiles_id_fk" FOREIGN KEY ("user_profile_id") REFERENCES "app"."user_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_favorites" ADD CONSTRAINT "user_favorites_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "core"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_favorites" ADD CONSTRAINT "user_favorites_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "core"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_favorites" ADD CONSTRAINT "user_favorites_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "core"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_favorites" ADD CONSTRAINT "user_favorites_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "matches"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_preferences" ADD CONSTRAINT "user_preferences_user_profile_id_user_profiles_id_fk" FOREIGN KEY ("user_profile_id") REFERENCES "app"."user_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coach_appointments_coach_idx" ON "core"."coach_appointments" USING btree ("coach_id","start_date");--> statement-breakpoint
CREATE INDEX "coach_appointments_team_idx" ON "core"."coach_appointments" USING btree ("team_id","start_date");--> statement-breakpoint
CREATE UNIQUE INDEX "coaches_slug_unique" ON "core"."coaches" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "coaches_entity_unique" ON "core"."coaches" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "coaches_display_name_idx" ON "core"."coaches" USING btree ("display_name");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_groups_stage_code_unique" ON "core"."competition_groups" USING btree ("stage_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_participants_unique" ON "core"."competition_participants" USING btree ("competition_season_id","team_id");--> statement-breakpoint
CREATE INDEX "competition_participants_team_idx" ON "core"."competition_participants" USING btree ("team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_seasons_comp_season_unique" ON "core"."competition_seasons" USING btree ("competition_id","season_id");--> statement-breakpoint
CREATE INDEX "competition_seasons_current_idx" ON "core"."competition_seasons" USING btree ("competition_id","is_current");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_stages_season_code_unique" ON "core"."competition_stages" USING btree ("competition_season_id","code");--> statement-breakpoint
CREATE INDEX "competition_stages_season_idx" ON "core"."competition_stages" USING btree ("competition_season_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "competitions_slug_unique" ON "core"."competitions" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "competitions_entity_unique" ON "core"."competitions" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "competitions_type_country_idx" ON "core"."competitions" USING btree ("competition_type","country_id");--> statement-breakpoint
CREATE UNIQUE INDEX "countries_iso2_unique" ON "core"."countries" USING btree ("iso2");--> statement-breakpoint
CREATE INDEX "countries_name_idx" ON "core"."countries" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "entity_media_unique" ON "core"."entity_media" USING btree ("entity_id","media_asset_id","role");--> statement-breakpoint
CREATE INDEX "entity_media_entity_idx" ON "core"."entity_media" USING btree ("entity_id");--> statement-breakpoint
-- entity_registry_canonical_key_unique already exists from Phase 2 (table CONSTRAINT).
CREATE INDEX "entity_registry_kind_status_idx" ON "core"."entity_registry" USING btree ("entity_kind","status");--> statement-breakpoint
CREATE INDEX "entity_registry_slug_idx" ON "core"."entity_registry" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "media_assets_bucket_key_unique" ON "core"."media_assets" USING btree ("bucket_kind","object_key");--> statement-breakpoint
CREATE INDEX "media_assets_hash_idx" ON "core"."media_assets" USING btree ("content_hash");--> statement-breakpoint
CREATE INDEX "player_memberships_player_start_idx" ON "core"."player_season_memberships" USING btree ("player_id","start_date");--> statement-breakpoint
CREATE INDEX "player_memberships_team_idx" ON "core"."player_season_memberships" USING btree ("team_id","start_date");--> statement-breakpoint
CREATE INDEX "player_memberships_open_idx" ON "core"."player_season_memberships" USING btree ("player_id") WHERE "core"."player_season_memberships"."end_date" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "players_slug_unique" ON "core"."players" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "players_entity_unique" ON "core"."players" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "players_display_name_idx" ON "core"."players" USING btree ("display_name");--> statement-breakpoint
CREATE INDEX "players_dob_idx" ON "core"."players" USING btree ("date_of_birth");--> statement-breakpoint
CREATE UNIQUE INDEX "seasons_label_unique" ON "core"."seasons" USING btree ("label");--> statement-breakpoint
CREATE INDEX "stadium_names_stadium_idx" ON "core"."stadium_names" USING btree ("stadium_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stadiums_slug_unique" ON "core"."stadiums" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "stadiums_entity_unique" ON "core"."stadiums" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "stadiums_country_idx" ON "core"."stadiums" USING btree ("country_id");--> statement-breakpoint
CREATE INDEX "team_names_team_idx" ON "core"."team_names" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "team_stadiums_team_idx" ON "core"."team_stadiums" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "team_stadiums_stadium_idx" ON "core"."team_stadiums" USING btree ("stadium_id");--> statement-breakpoint
CREATE UNIQUE INDEX "teams_slug_unique" ON "core"."teams" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "teams_entity_unique" ON "core"."teams" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "teams_kind_country_idx" ON "core"."teams" USING btree ("team_kind","country_id");--> statement-breakpoint
CREATE UNIQUE INDEX "match_events_match_key_unique" ON "matches"."match_events" USING btree ("match_id","event_key");--> statement-breakpoint
CREATE INDEX "match_events_match_seq_idx" ON "matches"."match_events" USING btree ("match_id","sequence");--> statement-breakpoint
CREATE INDEX "match_events_player_idx" ON "matches"."match_events" USING btree ("player_id");--> statement-breakpoint
CREATE UNIQUE INDEX "match_lineup_players_unique" ON "matches"."match_lineup_players" USING btree ("lineup_id","player_id");--> statement-breakpoint
CREATE INDEX "match_lineup_players_player_idx" ON "matches"."match_lineup_players" USING btree ("player_id");--> statement-breakpoint
CREATE UNIQUE INDEX "match_lineups_match_team_unique" ON "matches"."match_lineups" USING btree ("match_id","team_id");--> statement-breakpoint
CREATE INDEX "match_lineups_match_idx" ON "matches"."match_lineups" USING btree ("match_id");--> statement-breakpoint
CREATE INDEX "match_officials_match_idx" ON "matches"."match_officials" USING btree ("match_id");--> statement-breakpoint
CREATE INDEX "match_status_history_match_idx" ON "matches"."match_status_history" USING btree ("match_id","changed_at");--> statement-breakpoint
CREATE INDEX "matches_kickoff_status_idx" ON "matches"."matches" USING btree ("kickoff_at","status");--> statement-breakpoint
CREATE INDEX "matches_competition_season_idx" ON "matches"."matches" USING btree ("competition_season_id","kickoff_at");--> statement-breakpoint
CREATE INDEX "matches_home_team_idx" ON "matches"."matches" USING btree ("home_team_id","kickoff_at");--> statement-breakpoint
CREATE INDEX "matches_away_team_idx" ON "matches"."matches" USING btree ("away_team_id","kickoff_at");--> statement-breakpoint
CREATE INDEX "matches_status_live_idx" ON "matches"."matches" USING btree ("status") WHERE "matches"."matches"."status" IN ('live', 'scheduled');--> statement-breakpoint
CREATE UNIQUE INDEX "coach_season_statistics_unique" ON "statistics"."coach_season_statistics" USING btree ("competition_season_id","coach_id","team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "player_match_statistics_unique" ON "statistics"."player_match_statistics" USING btree ("match_id","player_id");--> statement-breakpoint
CREATE INDEX "player_match_statistics_player_idx" ON "statistics"."player_match_statistics" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "player_match_statistics_team_idx" ON "statistics"."player_match_statistics" USING btree ("team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "player_season_statistics_unique" ON "statistics"."player_season_statistics" USING btree ("competition_season_id","player_id","team_id");--> statement-breakpoint
CREATE INDEX "player_season_statistics_player_idx" ON "statistics"."player_season_statistics" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "ranking_entries_ranking_idx" ON "statistics"."ranking_entries" USING btree ("ranking_id","rank");--> statement-breakpoint
CREATE UNIQUE INDEX "rankings_unique" ON "statistics"."rankings" USING btree ("competition_season_id","ranking_type");--> statement-breakpoint
CREATE UNIQUE INDEX "standing_rows_unique" ON "statistics"."standing_rows" USING btree ("standings_id","team_id");--> statement-breakpoint
CREATE INDEX "standing_rows_rank_idx" ON "statistics"."standing_rows" USING btree ("standings_id","rank");--> statement-breakpoint
CREATE INDEX "standings_competition_season_idx" ON "statistics"."standings" USING btree ("competition_season_id","stage_id");--> statement-breakpoint
CREATE UNIQUE INDEX "statistic_definitions_code_unique" ON "statistics"."statistic_definitions" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "team_match_statistics_unique" ON "statistics"."team_match_statistics" USING btree ("match_id","team_id");--> statement-breakpoint
CREATE INDEX "team_match_statistics_team_idx" ON "statistics"."team_match_statistics" USING btree ("team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_season_statistics_unique" ON "statistics"."team_season_statistics" USING btree ("competition_season_id","team_id");--> statement-breakpoint
CREATE INDEX "team_season_statistics_team_idx" ON "statistics"."team_season_statistics" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "award_winners_award_idx" ON "history"."award_winners" USING btree ("award_id","year");--> statement-breakpoint
CREATE UNIQUE INDEX "awards_slug_unique" ON "history"."awards" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_champions_season_unique" ON "history"."competition_champions" USING btree ("competition_season_id");--> statement-breakpoint
CREATE INDEX "historical_milestones_entity_idx" ON "history"."historical_milestones" USING btree ("entity_kind","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rivalries_teams_unique" ON "history"."rivalries" USING btree ("team_a_id","team_b_id");--> statement-breakpoint
CREATE INDEX "rivalries_team_a_idx" ON "history"."rivalries" USING btree ("team_a_id");--> statement-breakpoint
CREATE INDEX "team_achievements_team_idx" ON "history"."team_achievements" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "transfers_player_date_idx" ON "history"."transfers" USING btree ("player_id","effective_date");--> statement-breakpoint
CREATE INDEX "transfers_to_team_idx" ON "history"."transfers" USING btree ("to_team_id","effective_date");--> statement-breakpoint
CREATE INDEX "data_conflicts_status_idx" ON "ingestion"."data_conflicts" USING btree ("status","entity_kind");--> statement-breakpoint
CREATE INDEX "entity_aliases_normalized_idx" ON "ingestion"."entity_aliases" USING btree ("alias_normalized");--> statement-breakpoint
CREATE INDEX "entity_aliases_entity_idx" ON "ingestion"."entity_aliases" USING btree ("canonical_entity_id");--> statement-breakpoint
CREATE INDEX "entity_merges_surviving_idx" ON "ingestion"."entity_merges" USING btree ("surviving_entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "external_entity_ids_provider_unique" ON "ingestion"."external_entity_ids" USING btree ("provider_code","entity_kind","external_id");--> statement-breakpoint
CREATE INDEX "external_entity_ids_canonical_idx" ON "ingestion"."external_entity_ids" USING btree ("canonical_entity_id");--> statement-breakpoint
CREATE INDEX "import_batches_status_idx" ON "ingestion"."import_batches" USING btree ("status","provider_code");--> statement-breakpoint
CREATE INDEX "import_errors_batch_idx" ON "ingestion"."import_errors" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "provider_coverage_provider_idx" ON "ingestion"."provider_coverage" USING btree ("provider_code","category");--> statement-breakpoint
CREATE UNIQUE INDEX "providers_code_unique" ON "ingestion"."providers" USING btree ("code");--> statement-breakpoint
CREATE INDEX "source_provenance_record_idx" ON "ingestion"."source_provenance" USING btree ("record_kind","record_id");--> statement-breakpoint
CREATE INDEX "source_provenance_provider_idx" ON "ingestion"."source_provenance" USING btree ("provider_code","fetched_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sync_checkpoints_workload_provider_unique" ON "ingestion"."sync_checkpoints" USING btree ("workload","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "api_credential_refs_env_unique" ON "system"."api_credential_refs" USING btree ("secret_env_var");--> statement-breakpoint
CREATE INDEX "api_credential_refs_provider_idx" ON "system"."api_credential_refs" USING btree ("provider_code","is_enabled");--> statement-breakpoint
CREATE UNIQUE INDEX "api_quota_groups_provider_name_unique" ON "system"."api_quota_groups" USING btree ("provider_code","name");--> statement-breakpoint
CREATE UNIQUE INDEX "api_usage_daily_unique" ON "system"."api_usage_daily" USING btree ("quota_group_id","usage_date");--> statement-breakpoint
CREATE INDEX "distributed_locks_expires_idx" ON "system"."distributed_locks" USING btree ("expires_at");--> statement-breakpoint
-- infrastructure_meta_key_unique already exists from Phase 2 (table CONSTRAINT).

CREATE INDEX "job_runs_job_idx" ON "system"."job_runs" USING btree ("job_id","started_at");--> statement-breakpoint
CREATE INDEX "rate_limit_windows_group_start_idx" ON "system"."rate_limit_windows" USING btree ("quota_group_id","window_start");--> statement-breakpoint
CREATE INDEX "storage_metrics_measured_idx" ON "system"."storage_metrics" USING btree ("measured_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sync_jobs_job_key_unique" ON "system"."sync_jobs" USING btree ("job_key");--> statement-breakpoint
CREATE INDEX "sync_jobs_status_next_idx" ON "system"."sync_jobs" USING btree ("status","next_run_at");--> statement-breakpoint
CREATE INDEX "sync_jobs_open_idx" ON "system"."sync_jobs" USING btree ("status","next_run_at") WHERE "system"."sync_jobs"."status" IN ('idle','queued','retry');--> statement-breakpoint
CREATE INDEX "system_logs_created_idx" ON "system"."system_logs" USING btree ("created_at","level");--> statement-breakpoint
CREATE UNIQUE INDEX "dream_xi_picks_squad_player_unique" ON "app"."dream_xi_picks" USING btree ("squad_id","player_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dream_xi_picks_squad_slot_unique" ON "app"."dream_xi_picks" USING btree ("squad_id","slot");--> statement-breakpoint
CREATE INDEX "dream_xi_squads_user_idx" ON "app"."dream_xi_squads" USING btree ("user_profile_id");--> statement-breakpoint
CREATE INDEX "user_favorites_user_type_idx" ON "app"."user_favorites" USING btree ("user_profile_id","favorite_type");--> statement-breakpoint
CREATE UNIQUE INDEX "user_favorites_team_unique" ON "app"."user_favorites" USING btree ("user_profile_id","team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_favorites_player_unique" ON "app"."user_favorites" USING btree ("user_profile_id","player_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_favorites_competition_unique" ON "app"."user_favorites" USING btree ("user_profile_id","competition_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_favorites_match_unique" ON "app"."user_favorites" USING btree ("user_profile_id","match_id");
-- user_profiles_supabase_user_id_unique already exists from Phase 2 (table CONSTRAINT).
