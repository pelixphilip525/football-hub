import { describe, expect, it } from "vitest";
import { assertPhase64d2bApproval } from "../scripts/phase64d2b/approvals";
import { parseOpenFootballText } from "../src/lib/football/openfootball-text";
import { resolveAssociation } from "../src/lib/football/fifa-associations";
import { assessTournamentScores } from "../src/lib/football/tournament-scores";
import { normalizeTournamentFixture } from "../src/lib/football/international-read-models";

describe("phase 6.4d.2b international import", () => {
  it("rejects a Phase 6.4D.2A token", () => {
    const prev = process.env.OWNER_PHASE64D2B_API_APPROVAL_TOKEN;
    process.env.OWNER_PHASE64D2B_API_APPROVAL_TOKEN = "OWNER_PHASE64D2A_API_OK";
    expect(() => assertPhase64d2bApproval("api")).toThrow(/Fail-closed/);
    if (prev === undefined) delete process.env.OWNER_PHASE64D2B_API_APPROVAL_TOKEN;
    else process.env.OWNER_PHASE64D2B_API_APPROVAL_TOKEN = prev;
  });

  it("keeps England, Scotland, Wales and Northern Ireland distinct", () => {
    const codes = ["England", "Scotland", "Wales", "Northern Ireland"].map((name) => resolveAssociation(name)?.fifaCode);
    expect(codes).toEqual(["ENG", "SCO", "WAL", "NIR"]);
    expect(resolveAssociation("United Kingdom")).toBeNull();
    expect(resolveAssociation("Ireland")?.fifaCode).toBe("IRL");
  });

  it("parses a group line and a two-score extra-time line", () => {
    const group = parseOpenFootballText({
      text: "▪ Group A\nThu Jun 12\n  17:00 UTC-3  Brazil v Croatia  3-1 (1-1)  @ Arena\n",
      calendarYear: 2014,
      defaultStage: "group",
    });
    expect(group.fixtures[0]).toMatchObject({
      homeName: "Brazil",
      awayName: "Croatia",
      kickoffPrecision: "exact",
      scores: { homeFt: 3, awayFt: 1, homeEt: null },
    });
    const knockout = parseOpenFootballText({
      text: "▪ Round of 16\nSat Jun 28\n 13:00 UTC-3  Brazil  1-1 a.e.t. (1-1, 1-1), 3-2 pen.  Chile  @ Mineirao\n",
      calendarYear: 2014,
      defaultStage: "knockout",
    });
    expect(knockout.fixtures[0]?.scores).toMatchObject({ homeFt: 1, awayFt: 1, homeEt: 1, awayEt: 1, homePen: 3, awayPen: 2 });
  });

  it("keeps Euro 2020 dates in 2021 without renaming the supplied edition year", () => {
    const parsed = parseOpenFootballText({
      text: "# all times local, CEST (UTC+2)\n▪ Group A\nJun 11\n  21:00  Turkey  0-3  Italy  @ Rome\n",
      calendarYear: 2021,
      defaultStage: "group",
    });
    expect(parsed.fixtures[0]?.date).toBe("2021-06-11");
    expect(parsed.fixtures[0]?.kickoffPrecision).toBe("exact");
  });

  it("accepts a valid extra-time result and a valid shootout separately", () => {
    expect(assessTournamentScores({
      stage: "knockout",
      scores: { homeFt: 1, awayFt: 1, homeEt: 2, awayEt: 1, homePen: null, awayPen: null },
    }).ok).toBe(true);
    expect(assessTournamentScores({
      stage: "knockout",
      scores: { homeFt: 1, awayFt: 1, homeEt: 1, awayEt: 1, homePen: 4, awayPen: 3 },
    })).toMatchObject({ ok: true, winnerSide: "home" });
  });

  it("rejects the invalid 1-1, 2-1 and shootout combination", () => {
    const invalid = normalizeTournamentFixture({
      id: "bad", edition: "2020", stage: "final", group: null, roundName: "Final",
      homeTeamId: "a", awayTeamId: "b", kickoffAt: "2021-07-11T19:00:00.000Z", kickoffPrecision: "exact",
      homeScoreFt: 1, awayScoreFt: 1, homeScoreEt: 2, awayScoreEt: 1, homeScorePen: 4, awayScorePen: 3, neutral: null,
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.reason).toBe("shootout_after_untied_score");
    expect(assessTournamentScores({
      stage: "knockout",
      scores: { homeFt: 1, awayFt: 0, homeEt: 0, awayEt: 0, homePen: null, awayPen: null },
    }).ok).toBe(false);
    expect(assessTournamentScores({
      stage: "knockout",
      scores: { homeFt: 0, awayFt: 0, homeEt: 0, awayEt: 0, homePen: 3, awayPen: 3 },
    }).ok).toBe(false);
    expect(assessTournamentScores({
      stage: "group",
      scores: { homeFt: 1, awayFt: 1, homeEt: 1, awayEt: 1, homePen: null, awayPen: null },
    }).ok).toBe(false);
  });
});
