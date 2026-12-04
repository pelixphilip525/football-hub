import { describe, expect, it } from "vitest";
import {
  chooseSeason,
  competitionTabs,
  directorySection,
  finalOutcome,
  isCompetitionSlug,
  recentForm,
  roundKind,
  tieKey,
} from "../src/lib/football/competition-centre";

const seasons = [
  { id: "current", label: "2026/27", name: "Premier League 2026/27", startYear: 2026, isCurrent: true, matches: 0, scored: 0 },
  { id: "latest", label: "2025/26", name: "Premier League 2025-26", startYear: 2025, isCurrent: false, matches: 380, scored: 353 },
];

describe("competition centre", () => {
  it("keeps archived competitions out of the active sections", () => {
    expect(directorySection({ archived: true, type: "league", tier: 1, slug: "pro-league" })).toBe("archived");
    expect(directorySection({ archived: false, type: "league", tier: 1, slug: "premier-league" })).toBe("primary");
    expect(directorySection({ archived: false, type: "league", tier: 1, slug: "primeira-liga" })).toBe("secondary");
    expect(directorySection({ archived: false, type: "league", tier: 1, slug: "pro-league" })).toBe("primary");
    expect(directorySection({ archived: false, type: "continental_club", tier: null })).toBe("continental");
    expect(directorySection({ archived: false, type: "international", tier: null })).toBe("international");
  });

  it("defaults to the latest season with results when the current season is empty", () => {
    const choice = chooseSeason(seasons, null);
    expect(choice.selected?.label).toBe("2025/26");
    expect(choice.historical).toBe(true);
    expect(choice.emptyCurrent).toBe(true);
    expect(chooseSeason(seasons, "2026/27").selected?.label).toBe("2026/27");
    expect(chooseSeason(seasons, "1999").requestedMissing).toBe(true);
  });

  it("adapts tabs to league and knockout formats", () => {
    expect(competitionTabs({ type: "league", hasStageTable: false, hasKnockout: false })).not.toContain("bracket");
    expect(competitionTabs({ type: "league", hasStageTable: false, hasKnockout: false })).toContain("standings");
    expect(competitionTabs({ type: "international", hasStageTable: true, hasKnockout: true })).toEqual(expect.arrayContaining(["standings", "bracket"]));
    expect(competitionTabs({ type: "continental_club", hasStageTable: false, hasKnockout: true })).not.toContain("standings");
  });

  it("uses a penalty score without treating it as the match score", () => {
    const result = finalOutcome({
      home: "Paris Saint-Germain",
      away: "Arsenal",
      homeId: "h",
      awayId: "a",
      homeFt: 1,
      awayFt: 1,
      homeEt: 1,
      awayEt: 1,
      homePen: 4,
      awayPen: 3,
      winnerId: null,
    });
    expect(result.score).toBe("1–1");
    expect(result.winner).toBe("Paris Saint-Germain");
    expect(result.method).toBe("penalty score");
    expect(finalOutcome({ ...result, home: "A", away: "B", homeId: "h", awayId: "a", homeFt: null, awayFt: null, homeEt: null, awayEt: null, homePen: null, awayPen: null, winnerId: null }).winner).toBeNull();
  });

  it("builds form from stored results and rejects a bad slug", () => {
    expect(recentForm("h", [
      { kickoffAt: "2026-05-01T15:00:00.000Z", homeTeamId: "h", awayTeamId: "a", homeFt: 1, awayFt: 0, status: "finished" },
      { kickoffAt: "2026-05-08T15:00:00.000Z", homeTeamId: "a", awayTeamId: "h", homeFt: 2, awayFt: 2, status: "finished" },
      { kickoffAt: "2026-04-01T15:00:00.000Z", homeTeamId: "h", awayTeamId: "a", homeFt: null, awayFt: null, status: "finished" },
    ])).toBe("WD");
    expect(roundKind("GROUP_STAGE")).toBe("group");
    expect(roundKind("LEAGUE_STAGE")).toBe("league");
    expect(roundKind("LAST_16")).toBe("knockout");
    expect(tieKey("LAST_16", "b", "a")).toBe(tieKey("LAST_16", "a", "b"));
    expect(isCompetitionSlug("premier-league")).toBe(true);
    expect(isCompetitionSlug("../admin")).toBe(false);
  });
});
