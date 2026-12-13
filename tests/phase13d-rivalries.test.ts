import { describe, expect, it } from "vitest";
import { pairSlug, parsePairSlug, summarizeEncounters, type Encounter } from "../src/lib/football/head-to-head";

function meeting(input: Partial<Encounter> & Pick<Encounter, "id" | "homeId" | "awayId" | "homeFt" | "awayFt">): Encounter {
  return { kickoff: "2024-01-01T15:00:00.000Z", status: "finished", homePen: null, awayPen: null, competition: "League", competitionSlug: "league", season: "2024/25", ...input };
}

describe("phase 13d rivalries", () => {
  it("keeps a stable pair route and rejects an invalid or identical pair", () => {
    expect(pairSlug("liverpool-fc", "arsenal-fc")).toBe("arsenal-fc__vs__liverpool-fc");
    expect(parsePairSlug("arsenal-fc__vs__liverpool-fc")?.left).toBe("arsenal-fc");
    expect(parsePairSlug("arsenal-fc")).toBeNull();
    expect(parsePairSlug("arsenal-fc__vs__arsenal-fc")).toBeNull();
  });

  it("counts reversed fixtures from regulation scores and ignores a missing score and shootout goals", () => {
    const stats = summarizeEncounters("a", "b", [
      meeting({ id: "1", homeId: "a", awayId: "b", homeFt: 2, awayFt: 0 }),
      meeting({ id: "2", homeId: "b", awayId: "a", homeFt: 1, awayFt: 1, homePen: 4, awayPen: 3 }),
      meeting({ id: "3", homeId: "a", awayId: "b", homeFt: null, awayFt: null, status: "finished" }),
      meeting({ id: "4", homeId: "b", awayId: "a", homeFt: 3, awayFt: 1 }),
    ]);
    expect(stats.eligible).toBe(3);
    expect(stats.excluded).toBe(1);
    expect(stats.winsA).toBe(1);
    expect(stats.winsB).toBe(1);
    expect(stats.draws).toBe(1);
    expect(stats.goalsA).toBe(4);
    expect(stats.goalsB).toBe(4);
    expect(stats.shootouts).toBe(1);
    expect(stats.home.winsA).toBe(1);
    expect(stats.home.winsB).toBe(1);
    expect(stats.biggestA?.score).toBe("2–0");
    expect(stats.biggestB?.score).toBe("3–1");
  });
});