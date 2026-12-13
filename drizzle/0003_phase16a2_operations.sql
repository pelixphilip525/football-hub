CREATE TABLE "history"."news_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"source_name" text NOT NULL,
	"canonical_url" text,
	"source_provider" text,
	"published_at" timestamp with time zone,
	"license" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "system"."admin_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_audit_actor_check" CHECK ("system"."admin_audit"."actor_id" ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
	CONSTRAINT "admin_audit_secret_check" CHECK ("system"."admin_audit"."action" !~* '(secret|password|token|api[_-]?key|postgres://)' and ("system"."admin_audit"."target" is null or "system"."admin_audit"."target" !~* '(secret|password|token|api[_-]?key|postgres://)'))
);
--> statement-breakpoint
CREATE TABLE "system"."collection_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"frequency_minutes" integer NOT NULL,
	"time_zone" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"competition_id" uuid,
	"request_budget" integer NOT NULL,
	"concurrency" smallint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collection_schedules_frequency_check" CHECK ("system"."collection_schedules"."frequency_minutes" >= 5),
	CONSTRAINT "collection_schedules_budget_check" CHECK ("system"."collection_schedules"."request_budget" >= 0),
	CONSTRAINT "collection_schedules_concurrency_check" CHECK ("system"."collection_schedules"."concurrency" >= 1 and "system"."collection_schedules"."concurrency" <= 4)
);
--> statement-breakpoint
ALTER TABLE "core"."media_assets" ADD COLUMN "license_url" text;--> statement-breakpoint
ALTER TABLE "core"."media_assets" ADD COLUMN "author" text;--> statement-breakpoint
ALTER TABLE "system"."api_credential_refs" ADD COLUMN "cooldown_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "system"."api_credential_refs" ADD COLUMN "last_success_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "system"."collection_schedules" ADD CONSTRAINT "collection_schedules_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "core"."competitions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "news_articles_canonical_url_unique" ON "history"."news_articles" USING btree ("canonical_url") WHERE "history"."news_articles"."canonical_url" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "news_articles_dated_unique" ON "history"."news_articles" USING btree ("source_name","title","published_at") WHERE "history"."news_articles"."published_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "news_articles_undated_unique" ON "history"."news_articles" USING btree ("source_name","title") WHERE "history"."news_articles"."canonical_url" is null and "history"."news_articles"."published_at" is null;--> statement-breakpoint
CREATE INDEX "admin_audit_created_idx" ON "system"."admin_audit" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "collection_schedules_name_unique" ON "system"."collection_schedules" USING btree ("name");--> statement-breakpoint
CREATE INDEX "collection_schedules_enabled_idx" ON "system"."collection_schedules" USING btree ("enabled","frequency_minutes");--> statement-breakpoint
CREATE INDEX "api_credential_refs_cooldown_idx" ON "system"."api_credential_refs" USING btree ("cooldown_until");