import { describe, expect, it } from "vitest";
import { dayRelation, formatPair, isMatchId, isUpcomingFixture, presentMatch, presentScores } from "../src/lib/football/match-centre";

const now = new Date("2026-12-04T12:00:00.000Z");

describe("match centre presentation", () => {
  it("formats regulation, extra time and penalties without turning gaps into zero", () => {
    expect(formatPair(null, 0)).toBeNull();
    expect(presentScores({ homeFt: 1, awayFt: 1, homeEt: 2, awayEt: 1, homePen: 4, awayPen: 3 })).toEqual({
      regulation: "1–1",
      extraTime: "2–1",
      penalties: "4–3",
    });
    expect(presentScores({ homeFt: 1, awayFt: 0, homeEt: null, awayEt: null, homePen: null, awayPen: null }).extraTime).toBeNull();
  });

  it("hides an unconfirmed midnight kickoff and does not call a past fixture upcoming", () => {
    const match = presentMatch({
      id: "11111111-1111-4111-8111-111111111111",
      competition: "Premier League",
      competitionId: "22222222-2222-4222-8222-222222222222",
      home: "Arsenal",
      away: "Chelsea",
      status: "scheduled",
      kickoffAt: "2026-05-17T00:00:00.000Z",
      kickoffPrecision: "exact",
      homeFt: null,
      awayFt: null,
      now,
    });
    expect(match.time).toBeNull();
    expect(match.score).toBeNull();
    expect(match.upcoming).toBe(false);
    expect(isUpcomingFixture("scheduled", "2026-12-05T15:00:00.000Z", now)).toBe(true);
  });

  it("labels historical days separately from today and rejects a bad id", () => {
    expect(dayRelation("2026-05-30", "2026-12-04")).toBe("historical");
    expect(dayRelation("2026-12-04", "2026-12-04")).toBe("today");
    expect(isMatchId("not-a-match")).toBe(false);
  });
});
