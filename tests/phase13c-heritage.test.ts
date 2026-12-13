import { describe, expect, it } from "vitest";
import { assessHistoryApply, buildHistoryPlan, designateLegend, presentAwardWinner } from "../src/lib/heritage/collection";

describe("phase 13c legends history awards", () => {
  it("does not designate a legend from a stored appearance", () => {
    expect(designateLegend({ explicit: false })).toBe("not_designated");
    expect(designateLegend({ explicit: true })).toBe("designated");
  });

  it("keeps a missing award holder and year unset", () => {
    expect(presentAwardWinner({ playerId: null, teamId: null, year: null })).toEqual({ holder: "not_stored", year: null });
    expect(presentAwardWinner({ playerId: "p", teamId: null, year: 2024 })).toEqual({ holder: "player", year: 2024 });
  });

  it("plans trophy collection without retrieval", () => {
    expect(buildHistoryPlan()).toMatchObject({ endpoint: "/trophies", requests: 0, retrieval: false });
    expect(assessHistoryApply({}, true).blockers).toContain("approval_required");
    expect(assessHistoryApply({}, false).apply).toBe(false);
  });
});
