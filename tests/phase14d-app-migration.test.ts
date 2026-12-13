import { describe, expect, it } from "vitest";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";

class Rollback extends Error {}

function codeOf(error: unknown) {
  return typeof error === "object" && error && "code" in error ? String(error.code) : "";
}

describe("phase 14d application migration on TEST", () => {
  it("stores a description and coach or stadium favorite, then rolls the writes back", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    try {
      expect(test.identity.hostFingerprint).not.toBe(primary.identity.hostFingerprint);
      const [before] = await test.sql<{ n: number }[]>`select count(*)::int as n from app.user_favorites`;
      try {
      await test.sql.begin(async (tx) => {
        const [coach] = await tx<{ id: string }[]>`select id::text as id from core.coaches limit 1`;
        const [stadium] = await tx<{ id: string }[]>`select id::text as id from core.stadiums limit 1`;
        const [team] = await tx<{ id: string }[]>`select id::text as id from core.teams where is_archived = false limit 1`;
        const [player] = await tx<{ id: string }[]>`select id::text as id from core.players where is_archived = false limit 1`;
        expect(coach?.id).toBeTruthy();
        expect(stadium?.id).toBeTruthy();
        expect(team?.id).toBeTruthy();
        expect(player?.id).toBeTruthy();
        const marker = crypto.randomUUID();
        const [owner] = await tx<{ id: string }[]>`insert into app.user_profiles (supabase_user_id, display_name, timezone) values (${`phase14d-${marker}-a`}, 'Ada', 'Europe/London') returning id::text as id`;
        const [other] = await tx<{ id: string }[]>`insert into app.user_profiles (supabase_user_id) values (${`phase14d-${marker}-b`}) returning id::text as id`;
        await tx`insert into app.user_preferences (user_profile_id, theme, settings_json) values (${owner!.id}::uuid, 'dark', ${tx.json({ dateFormat: "dmy", timeFormat: "24" })})`;
        const [prefs] = await tx<{ theme: string; date_format: string }[]>`select theme, settings_json->>'dateFormat' as date_format from app.user_preferences where user_profile_id = ${owner!.id}::uuid`;
        expect(prefs?.theme).toBe("dark");
        expect(prefs?.date_format).toBe("dmy");
        const [squad] = await tx<{ description: string }[]>`insert into app.dream_xi_squads (user_profile_id, name, description) values (${owner!.id}::uuid, 'Test XI', 'A stored note') returning description`;
        expect(squad?.description).toBe("A stored note");
        await tx`insert into app.user_favorites (user_profile_id, favorite_type, team_id) values (${owner!.id}::uuid, 'team', ${team!.id}::uuid)`;
        await tx`insert into app.user_favorites (user_profile_id, favorite_type, coach_id) values (${owner!.id}::uuid, 'coach', ${coach!.id}::uuid)`;
        await tx`insert into app.user_favorites (user_profile_id, favorite_type, stadium_id) values (${owner!.id}::uuid, 'stadium', ${stadium!.id}::uuid)`;
        await tx`savepoint duplicate_coach`;
        let duplicate = "";
        try {
          await tx`insert into app.user_favorites (user_profile_id, favorite_type, coach_id) values (${owner!.id}::uuid, 'coach', ${coach!.id}::uuid)`;
        } catch (error) {
          duplicate = codeOf(error);
          await tx`rollback to savepoint duplicate_coach`;
        }
        expect(duplicate).toBe("23505");
        await tx`savepoint bad_coach`;
        let foreign = "";
        try {
          await tx`insert into app.user_favorites (user_profile_id, favorite_type, coach_id) values (${owner!.id}::uuid, 'coach', ${crypto.randomUUID()}::uuid)`;
        } catch (error) {
          foreign = codeOf(error);
          await tx`rollback to savepoint bad_coach`;
        }
        expect(foreign).toBe("23503");
        await tx`savepoint two_entities`;
        let check = "";
        try {
          await tx`insert into app.user_favorites (user_profile_id, favorite_type, team_id, player_id) values (${owner!.id}::uuid, 'team', ${team!.id}::uuid, ${player!.id}::uuid)`;
        } catch (error) {
          check = codeOf(error);
          await tx`rollback to savepoint two_entities`;
        }
        expect(check).toBe("23514");
        const owned = await tx<{ n: number }[]>`select count(*)::int as n from app.user_favorites where user_profile_id = ${owner!.id}::uuid`;
        const foreignRows = await tx<{ n: number }[]>`select count(*)::int as n from app.user_favorites where user_profile_id = ${other!.id}::uuid`;
        expect(owned[0]?.n).toBe(3);
        expect(foreignRows[0]?.n).toBe(0);
        throw new Rollback();
      });
      } catch (error) {
        if (!(error instanceof Rollback)) throw error;
      }
      const [after] = await test.sql<{ n: number }[]>`select count(*)::int as n from app.user_favorites`;
      expect(after?.n).toBe(before?.n);
    } finally {
      await test.end();
      await primary.end();
    }
  }, 60_000);
});
