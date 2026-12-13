import { describe, expect, it } from "vitest";
import { FORMATION_IDS, FORMATIONS, canReadSquad, remapFormation, squadDraftSchema } from "../src/lib/football/dream-xi";

const player = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";

describe("phase 14b dream xi", () => {
  it("gives every formation 11 slots and one goalkeeper", () => {
    for (const id of FORMATION_IDS) {
      const slots = FORMATIONS[id];
      expect(new Set(slots.map((slot) => slot.id)).size).toBe(11);
      expect(slots.filter((slot) => slot.line === "GK")).toHaveLength(1);
    }
  });

  it("rejects a duplicate player, an unknown slot, and a captain who is not selected", () => {
    expect(squadDraftSchema.safeParse({ name: "XI", formation: "4-3-3", isPublic: false, captainPlayerId: null, picks: [{ playerId: player, slot: "gk" }, { playerId: player, slot: "st" }] }).success).toBe(false);
    expect(squadDraftSchema.safeParse({ name: "XI", formation: "4-3-3", isPublic: false, captainPlayerId: null, picks: [{ playerId: player, slot: "bench" }] }).success).toBe(false);
    expect(squadDraftSchema.safeParse({ name: "XI", formation: "4-3-3", isPublic: false, captainPlayerId: other, picks: [{ playerId: player, slot: "gk" }] }).success).toBe(false);
    expect(squadDraftSchema.safeParse({ name: "XI", formation: "4-3-3", isPublic: true, captainPlayerId: player, picks: [{ playerId: player, slot: "gk" }] }).success).toBe(true);
  });

  it("keeps a goalkeeper when the formation changes and displaces the extra forward", () => {
    const mapped = remapFormation("4-3-3", "4-4-2", [
      { slot: "gk", playerId: player },
      { slot: "lw", playerId: other },
      { slot: "st", playerId: "33333333-3333-4333-8333-333333333333" },
      { slot: "rw", playerId: "44444444-4444-4444-8444-444444444444" },
    ]);
    expect(mapped.picks.find((pick) => pick.slot === "gk")?.playerId).toBe(player);
    expect(mapped.displaced).toHaveLength(1);
    expect(canReadSquad("owner", false, "other")).toBe(false);
    expect(canReadSquad("owner", true, null)).toBe(true);
  });
});
