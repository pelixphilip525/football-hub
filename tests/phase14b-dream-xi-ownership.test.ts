import { describe, expect, it } from "vitest";
import { openPrimaryAndTestTargets } from "@/lib/db/target-client";
import type { SquadDraft } from "@/lib/football/dream-xi";
import { deleteOwnedSquad, readVisibleSquad, saveOwnedSquad } from "@/lib/football/dream-xi-store";

class Rollback extends Error {}

describe("phase 14b dream xi ownership", () => {
  it("hides a private squad from another user and rolls the TEST writes back", async () => {
    const { primary, test } = openPrimaryAndTestTargets();
    try {
      await test.sql.begin(async (tx) => {
        const players = await tx<{ id: string }[]>`select id::text as id from core.players where is_archived = false limit 1`;
        expect(players.length).toBe(1);
        const marker = crypto.randomUUID();
        const [owner] = await tx<{ id: string }[]>`insert into app.user_profiles (supabase_user_id) values (${`phase14b-${marker}-a`}) returning id::text as id`;
        const [other] = await tx<{ id: string }[]>`insert into app.user_profiles (supabase_user_id) values (${`phase14b-${marker}-b`}) returning id::text as id`;
        const draft: SquadDraft = { name: "Private XI", formation: "4-3-3", isPublic: false, captainPlayerId: players[0]!.id, picks: [{ playerId: players[0]!.id, slot: "gk" }] };
        const saved = await saveOwnedSquad(tx, owner!.id, draft);
        const id = saved.id;
        expect(await readVisibleSquad(tx, id, null)).toBeNull();
        expect(await readVisibleSquad(tx, id, other!.id)).toBeNull();
        expect((await readVisibleSquad(tx, id, owner!.id))?.picks[0]?.captain).toBe(true);
        await expect(saveOwnedSquad(tx, other!.id, { ...draft, name: "Taken" }, id)).rejects.toThrow("Forbidden");
        expect(await deleteOwnedSquad(tx, other!.id, id)).toBe(false);
        await saveOwnedSquad(tx, owner!.id, { ...draft, isPublic: true }, id);
        expect((await readVisibleSquad(tx, id, null))?.isPublic).toBe(true);
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    } finally {
      await test.end();
      await primary.end();
    }
  });
});