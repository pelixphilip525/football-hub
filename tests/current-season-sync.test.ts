import { describe, expect, it } from "vitest";
import {
  assessSyncApply,
  assertSyncApproval,
  assertSyncTestHost,
  readSyncBackupEvidence,
  buildSyncPlan,
  executeCurrentSeasonSync,
  footballDataSyncFetch,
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

  it("executes a mocked provider response without finishing an unscored match or writing standings", async () => {
    const plan = buildSyncPlan({ mode: "all", now, competition: "PL", requestLimit: 3, dryRun: false });
    const stored = new Map<string, { status: string; homeFt: number | null; awayFt: number | null }>([
      ["10", { status: "scheduled", homeFt: null, awayFt: null }],
    ]);
    const persisted: string[] = [];
    const requests = [
      plan.requests.find((request) => request.operation === "standings")!,
      plan.requests.find((request) => request.mode === "results")!,
      plan.requests.find((request) => request.mode === "fixtures")!,
    ];
    const result = await executeCurrentSeasonSync({
      requests,
      quotaRemaining: 1,
      fetch: (request) => footballDataSyncFetch({
        competitionMatches: async () => ({
          ok: true,
          data: {
            matches: [
              { id: 10, status: "FINISHED", utcDate: "2026-05-17T15:00:00Z", homeTeam: { id: 1 }, awayTeam: { id: 2 }, score: { fullTime: { home: null, away: 1 } } },
              { id: 11, status: "FINISHED", utcDate: "2026-05-17T15:00:00Z", homeTeam: { id: 1 }, awayTeam: { id: 2 }, score: { fullTime: { home: 2, away: 1 } } },
              { id: 12, status: "SCHEDULED", utcDate: "2026-12-20T15:00:00Z", homeTeam: { id: 9 }, awayTeam: { id: 8 } },
            ],
          },
        }),
      }, request),
      loadStored: async (id) => stored.get(id) ?? null,
      resolveTeam: async (id) => (id === "9" ? null : `team-${id}`),
      persist: async (row) => {
        persisted.push(row.externalId);
        stored.set(row.externalId, { status: row.decision.status, homeFt: row.decision.homeFt, awayFt: row.decision.awayFt });
      },
    });
    expect(persisted).toEqual(["11"]);
    expect(result.outcomes.find((row) => row.externalId === "10")?.reason).toBe("refused_finish_without_scores");
    expect(result.outcomes.find((row) => row.externalId === "12")?.reason).toBe("unresolved_team");
    expect(result.outcomes.some((row) => row.reason === "standings_writer_unsupported")).toBe(true);
    expect(result.requestsUsed).toBe(1);
    expect(result.blockers).toContain("quota_exhausted");
    expect(assessSyncApply({ token: "OWNER_FOOTBALL_SYNC_OK", target: "primary", branchOk: true, backupRecoverable: true, quotaAvailable: true }).blockers).toContain("isolated_test_target_required");
    const evidence = readSyncBackupEvidence(
      { sha256: "abc", backupRecoverable: true },
      { ok: true, checksumSha256: "abc", backupRecoverable: true, migrationHashes: ["dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be", "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb"], counts: { matches: 17787 } },
    );
    expect(evidence.ok).toBe(true);
    expect(readSyncBackupEvidence({ backupRecoverable: true }, { backupRecoverable: true }).ok).toBe(false);
    expect(assertSyncTestHost({ hostFingerprint: "ep-holy-rice-bimtgatl.example", databaseName: "neondb" }).ok).toBe(true);
    expect(assertSyncTestHost({ hostFingerprint: "ep-blue-frog-bi1rmaxd.example", databaseName: "neondb" }).ok).toBe(false);
    expect(assertSyncTestHost({ hostFingerprint: "ep-dark-tooth-bi64z5tf.example", databaseName: "neondb" }).ok).toBe(false);
  });

  it("reads a provider match list through the existing normalizer", () => {
    const rows = readFootballDataMatches({
      matches: [{ id: 9, status: "FINISHED", score: { fullTime: { home: 1, away: 0 } } }],
    });
    expect(rows).toEqual([{ externalId: "9", status: "finished", homeFt: 1, awayFt: 0 }]);
  });
});
