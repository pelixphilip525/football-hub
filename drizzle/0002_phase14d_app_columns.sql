ALTER TABLE "app"."dream_xi_squads" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "app"."user_favorites" ADD COLUMN "coach_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."user_favorites" ADD COLUMN "stadium_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."user_favorites" ADD CONSTRAINT "user_favorites_coach_id_coaches_id_fk" FOREIGN KEY ("coach_id") REFERENCES "core"."coaches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_favorites" ADD CONSTRAINT "user_favorites_stadium_id_stadiums_id_fk" FOREIGN KEY ("stadium_id") REFERENCES "core"."stadiums"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "user_favorites_coach_unique" ON "app"."user_favorites" USING btree ("user_profile_id","coach_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_favorites_stadium_unique" ON "app"."user_favorites" USING btree ("user_profile_id","stadium_id");--> statement-breakpoint
ALTER TABLE "app"."user_favorites" ADD CONSTRAINT "user_favorites_one_entity_check" CHECK (((team_id is not null)::int + (player_id is not null)::int + (competition_id is not null)::int + (match_id is not null)::int + (coach_id is not null)::int + (stadium_id is not null)::int) = 1);