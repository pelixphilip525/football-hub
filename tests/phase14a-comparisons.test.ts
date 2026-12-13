import { describe, expect, it } from "vitest";
import { assignRanks, shown, summarizeTeamRecord } from "../src/lib/football/comparison";
import { parsePairSlug } from "../src/lib/football/head-to-head";
import { qualifies, RATE_SAMPLE } from "../src/lib/football/statistics-centre";
import type { Encounter } from "../src/lib/football/head-to-head";

function row(input: Partial<Encounter> & Pick<Encounter, "id" | "homeId" | "awayId" | "homeFt" | "awayFt">): Encounter {
  return { kickoff: "2024-05-01T15:00:00.000Z", status: "finished", homePen: null, awayPen: null, competition: "League", competitionSlug: "league", season: "2024/25", ...input };
}

describe("phase 14a comparisons and rankings", () => {
  it("rejects a duplicate pair and keeps a missing value unset", () => {
    expect(parsePairSlug("arsenal-fc__vs__arsenal-fc")).toBeNull();
    expect(shown(null)).toBe("Not stored");
    expect(shown(0)).toBe("0");
  });

  it("shares a rank for tied values and keeps the sample minimum", () => {
    const ranked = assignRanks([{ name: "Beta", value: 2 }, { name: "Alpha", value: 2 }, { name: "Gamma", value: 1 }]);
    expect(ranked.map((row) => [row.name, row.rank])).toEqual([["Alpha", 1], ["Beta", 1], ["Gamma", 3]]);
    expect(assignRanks([{ name: "Beta", value: 0.8 }, { name: "Alpha", value: 0.4 }], "lower").map((row) => row.name)).toEqual(["Alpha", "Beta"]);
    expect(qualifies(7, RATE_SAMPLE)).toBe(false);
    expect(qualifies(8, RATE_SAMPLE)).toBe(true);
  });

  it("excludes a missing score and does not add shootout goals to a team record", () => {
    const stats = summarizeTeamRecord("a", [
      row({ id: "1", homeId: "a", awayId: "b", homeFt: 2, awayFt: 0 }),
      row({ id: "2", homeId: "b", awayId: "a", homeFt: 1, awayFt: 1, homePen: 5, awayPen: 4 }),
      row({ id: "3", homeId: "a", awayId: "b", homeFt: null, awayFt: null }),
    ]);
    expect(stats.eligible).toBe(2);
    expect(stats.excluded).toBe(1);
    expect(stats.wins).toBe(1);
    expect(stats.draws).toBe(1);
    expect(stats.goalsFor).toBe(3);
    expect(stats.clean).toBe(1);
  });
});
