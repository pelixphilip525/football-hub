import { describe, expect, it } from "vitest";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";
import { deleteOwnedFavorite, insertOwnedFavorite } from "@/lib/football/favorites-centre";

class Rollback extends Error {}

describe("phase 14c favorites ownership", () => {
  it("keeps a favorite on its owner, blocks a duplicate, and rolls the TEST writes back", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    try {
      await test.sql.begin(async (tx) => {
        const teams = await tx<{ id: string }[]>`select id::text as id from core.teams where is_archived = false limit 1`;
        expect(teams.length).toBe(1);
        const marker = crypto.randomUUID();
        const [owner] = await tx<{ id: string }[]>`insert into app.user_profiles (supabase_user_id) values (${`phase14c-${marker}-a`}) returning id::text as id`;
        const [other] = await tx<{ id: string }[]>`insert into app.user_profiles (supabase_user_id) values (${`phase14c-${marker}-b`}) returning id::text as id`;
        expect(await insertOwnedFavorite(tx, owner!.id, "team", teams[0]!.id)).toBe("created");
        expect(await insertOwnedFavorite(tx, owner!.id, "team", teams[0]!.id)).toBe("duplicate");
        const owned = await tx<{ id: string }[]>`select id::text as id from app.user_favorites where user_profile_id = ${owner!.id}::uuid`;
        const foreign = await tx<{ id: string }[]>`select id::text as id from app.user_favorites where user_profile_id = ${other!.id}::uuid`;
        expect(owned).toHaveLength(1);
        expect(foreign).toHaveLength(0);
        expect(await deleteOwnedFavorite(tx, other!.id, owned[0]!.id)).toBe(false);
        expect(await deleteOwnedFavorite(tx, owner!.id, owned[0]!.id)).toBe(true);
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    } finally {
      await test.end();
      await primary.end();
    }
  }, 60_000);
});
