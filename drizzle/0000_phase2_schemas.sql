-- Phase 2 foundation: logical schemas + minimal tables.
-- Apply with: npm run db:migrate (requires DATABASE_DIRECT_URL / DATABASE_URL)
-- Non-destructive: CREATE IF NOT EXISTS only.

CREATE SCHEMA IF NOT EXISTS "core";
CREATE SCHEMA IF NOT EXISTS "matches";
CREATE SCHEMA IF NOT EXISTS "statistics";
CREATE SCHEMA IF NOT EXISTS "history";
CREATE SCHEMA IF NOT EXISTS "ingestion";
CREATE SCHEMA IF NOT EXISTS "system";
CREATE SCHEMA IF NOT EXISTS "app";

CREATE TABLE IF NOT EXISTS "core"."entity_registry" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "entity_kind" text NOT NULL,
  "canonical_key" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "entity_registry_canonical_key_unique" UNIQUE("canonical_key")
);

CREATE TABLE IF NOT EXISTS "ingestion"."sync_checkpoints" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workload" text NOT NULL,
  "provider" text NOT NULL,
  "cursor" text,
  "status" text DEFAULT 'idle' NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "system"."infrastructure_meta" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "key" text NOT NULL,
  "value" text,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "infrastructure_meta_key_unique" UNIQUE("key")
);

CREATE TABLE IF NOT EXISTS "app"."user_profiles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "supabase_user_id" text NOT NULL,
  "display_name" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "user_profiles_supabase_user_id_unique" UNIQUE("supabase_user_id")
);
