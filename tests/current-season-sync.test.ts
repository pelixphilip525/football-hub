import { describe, expect, it } from "vitest";
import {
  assertSyncApproval,
  buildSyncPlan,
  readFootballDataMatches,
  reconcileMatch,
  seasonFor,
} from "../src/lib/ingestion/current-season-sync";

const now = new Date("2026-12-04T12:00:00.000Z");

describe("current season sync", () => {
  it("plans the free-list leagues and reports current-season gaps", () => {
    const plan = buildSyncPlan({ mode: "plan", now, dryRun: true });
    expect(plan.seasonLabel).toBe("2026/27");
    expect(plan.supported.map((item) => item.fdCode)).toEqual(["PL", "PD", "SA", "BL1", "FL1", "PPL", "DED"]);
    expect(plan.unsupported.map((item) => item.name)).toContain("Saudi Pro League");
    expect(plan.unsupported.map((item) => item.name)).toContain("UEFA Champions League");
    expect(plan.requests.some((request) => request.fdCode === "BSA")).toBe(false);
    expect(plan.estimatedRequests).toBe(21);
    expect(plan.dryRun).toBe(true);
  });

  it("limits and resumes without repeating a completed request", () => {
    const first = buildSyncPlan({ mode: "fixtures", now, requestLimit: 2 });
    const second = buildSyncPlan({
      mode: "fixtures",
      now,
      requestLimit: 2,
      completed: first.requests.map((request) => request.id),
    });
    expect(first.requests).toHaveLength(2);
    expect(second.requests.map((request) => request.id)).not.toEqual(first.requests.map((request) => request.id));
  });

  it("refuses to finish a past fixture without both scores and keeps a verified score", () => {
    expect(reconcileMatch(
      { status: "scheduled", homeFt: null, awayFt: null },
      { externalId: "1", status: "finished", homeFt: null, awayFt: 1 },
    ).reason).toBe("refused_finish_without_scores");
    const kept = reconcileMatch(
      { status: "finished", homeFt: 2, awayFt: 1 },
      { externalId: "1", status: "scheduled", homeFt: null, awayFt: null },
    );
    expect(kept.action).toBe("skip");
    expect(kept.homeFt).toBe(2);
    expect(kept.awayFt).toBe(1);
  });

  it("accepts a verified result and rejects earlier approval tokens", () => {
    const updated = reconcileMatch(
      { status: "scheduled", homeFt: null, awayFt: null },
      { externalId: "9", status: "finished", homeFt: 1, awayFt: 0 },
    );
    expect(updated).toMatchObject({ action: "update", status: "finished", homeFt: 1, awayFt: 0 });
    expect(assertSyncApproval("OWNER_MEDIA_COLLECT_OK").ok).toBe(false);
    expect(assertSyncApproval("OWNER_FOOTBALL_SYNC_OK").ok).toBe(true);
    expect(seasonFor("split", now).label).toBe("2026/27");
  });

  it("reads a provider match list through the existing normalizer", () => {
    const rows = readFootballDataMatches({
      matches: [{ id: 9, status: "FINISHED", score: { fullTime: { home: 1, away: 0 } } }],
    });
    expect(rows).toEqual([{ externalId: "9", status: "finished", homeFt: 1, awayFt: 0 }]);
  });
});
