import { describe, expect, it } from "vitest";
import { assertPhase64eAuditApproval } from "../scripts/phase64e/approvals";
import {
  assertReadOnlyQuery,
  cacheKey,
  deriveLeagueTable,
  eligibility,
  headToHead,
  jsonSafe,
  recentForm,
  recordedStreak,
  standingInvariants,
  teamSummary,
} from "../src/lib/statistics/historical";
import type { HistoricalFixture } from "../src/lib/statistics/historical";
import { boundedSearchLimit, coachAppointmentView, matchCenterItem, prefixSearchTerm } from "../src/lib/statistics/read-models";

const at = "2026-12-03T00:00:00.000Z";

function fixture(partial: Partial<HistoricalFixture> & Pick<HistoricalFixture, "id" | "homeTeamId" | "awayTeamId">): HistoricalFixture {
  return {
    status: "finished",
    kickoffAt: "2024-08-01T15:00:00.000Z",
    kickoffPrecision: "exact",
    competitionSeasonId: "season",
    roundName: null,
    stageId: null,
    homeFt: 1,
    awayFt: 0,
    homeEt: null,
    awayEt: null,
    homePen: null,
    awayPen: null,
    ...partial,
  };
}

describe("phase 6.4E statistics", () => {
  it("rejects an earlier phase token", () => {
    const key = "OWNER_PHASE64E_AUDIT_APPROVAL_TOKEN";
    const previous = process.env[key];
    process.env[key] = "OWNER_PHASE64D3A_API_OK";
    expect(() => assertPhase64eAuditApproval()).toThrow(/previous phase token/);
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });

  it("keeps regulation, extra time and shootouts separate", () => {
    const shootout = fixture({
      id: "s", homeTeamId: "a", awayTeamId: "b", homeFt: 1, awayFt: 1, homePen: 4, awayPen: 3,
    });
    expect(eligibility(shootout, "regulation").eligible).toBe(true);
    const table = deriveLeagueTable({ fixtures: [shootout], calculatedAt: at, scope: "test" });
    expect(table.rows.every((row) => row.draws === 1 && row.points === 1)).toBe(true);
    expect(eligibility(fixture({ id: "x", homeTeamId: "a", awayTeamId: "b", status: "scheduled", homeFt: null, awayFt: null }), "regulation").eligible).toBe(false);
    expect(eligibility(fixture({ id: "p", homeTeamId: "a", awayTeamId: "b", status: "postponed", homeFt: null, awayFt: null }), "regulation").eligible).toBe(false);
  });

  it("checks a three-match table against known totals", () => {
    const fixtures = [
      fixture({ id: "1", homeTeamId: "a", awayTeamId: "b", homeFt: 2, awayFt: 0, kickoffAt: "2024-08-01T15:00:00.000Z" }),
      fixture({ id: "2", homeTeamId: "b", awayTeamId: "c", homeFt: 1, awayFt: 1, kickoffAt: "2024-08-08T15:00:00.000Z" }),
      fixture({ id: "3", homeTeamId: "c", awayTeamId: "a", homeFt: 0, awayFt: 3, kickoffAt: "2024-08-15T15:00:00.000Z" }),
      fixture({ id: "4", homeTeamId: "a", awayTeamId: "b", status: "scheduled", homeFt: null, awayFt: null }),
    ];
    const table = deriveLeagueTable({ fixtures, calculatedAt: at, scope: "league" });
    const invariants = standingInvariants(table.rows, 3);
    expect(invariants).toEqual({
      playedEqualsResults: true,
      goalDifference: true,
      appearances: true,
      winsEqualLosses: true,
      goalsBalance: true,
      drawsEven: true,
    });
    expect(table.official).toBe(false);
    const summary = teamSummary({ teamId: "a", fixtures, calculatedAt: at });
    if (!("played" in summary)) throw new Error("summary missing");
    expect(summary.played).toBe(2);
    expect(summary.wins).toBe(2);
    expect(summary.goalsFor).toBe(5);
    expect(summary.cleanSheets).toBe(2);
  });

  it("keeps head-to-head symmetric and form chronological", () => {
    const fixtures = [
      fixture({ id: "old", homeTeamId: "a", awayTeamId: "b", homeFt: 1, awayFt: 0, kickoffAt: "2024-01-01T15:00:00.000Z" }),
      fixture({ id: "new", homeTeamId: "b", awayTeamId: "a", homeFt: 2, awayFt: 2, kickoffAt: "2024-02-01T15:00:00.000Z" }),
    ];
    const forward = headToHead({ teamA: "a", teamB: "b", fixtures, calculatedAt: at });
    const reverse = headToHead({ teamA: "b", teamB: "a", fixtures, calculatedAt: at });
    expect(forward.teamAWins).toBe(reverse.teamBWins);
    expect(forward.teamAGoals).toBe(reverse.teamBGoals);
    expect(forward.meetings).toEqual(["old", "new"]);
    const form = recentForm({ teamId: "a", fixtures, limit: 5, calculatedAt: at });
    expect(form.matches.map((match) => match.result)).toEqual(["D", "W"]);
    expect(form.matches[0]?.shootout).toBe(false);
  });

  it("does not bridge a scoring streak across a loss", () => {
    const fixtures = [
      fixture({ id: "1", homeTeamId: "a", awayTeamId: "b", homeFt: 1, awayFt: 0, kickoffAt: "2024-01-01T00:00:00.000Z" }),
      fixture({ id: "2", homeTeamId: "a", awayTeamId: "c", homeFt: 0, awayFt: 1, kickoffAt: "2024-01-08T00:00:00.000Z" }),
      fixture({ id: "3", homeTeamId: "a", awayTeamId: "d", homeFt: 2, awayFt: 0, kickoffAt: "2024-01-15T00:00:00.000Z" }),
    ];
    expect(recordedStreak({ teamId: "a", fixtures, kind: "wins" }).length).toBe(1);
    expect(recordedStreak({ teamId: "a", fixtures, kind: "wins" }).realWorldCurrent).toBe("unverified");
  });

  it("hides an unverified midnight kickoff and serializes bigint", () => {
    const item = matchCenterItem({
      id: "m", kickoffAt: "2024-08-01T00:00:00.000Z", kickoffPrecision: "exact",
      homeTeamId: "a", awayTeamId: "b", homeFt: null, awayFt: null, homeEt: null, awayEt: null, homePen: null, awayPen: null,
    });
    expect(item.displayKickoffTime).toBe(false);
    expect(item.regulation.availability).toBe("unavailable");
    expect(jsonSafe({ bytes: BigInt(10) }).bytes).toBe("10");
    expect(cacheKey(["team", null])).toContain("6.4e.1");
    expect(coachAppointmentView({ startDate: "2020-01-01", endDate: null }).verifiedCurrentManager).toBe(false);
    expect(boundedSearchLimit(10)).toBe(10);
    expect(() => prefixSearchTerm("%")).toThrow(/wildcard/);
    expect(() => assertReadOnlyQuery("delete from matches.matches")).toThrow(/read-only/);
  });
});
