import { describe, expect, it } from "vitest";
import {
  classifyTeamLookup,
  officialStandingGroups,
  readPostMigrationRecovery,
  assessSyncApply,
  assertSyncApproval,
  assertSyncProductionApproval,
  assertSyncProductionHost,
  assertSyncTestHost,
  buildRetainedSyncResponse,
  PRODUCTION_NEW_MATCH_LIMIT,
  syncCheckpointFile,
  verifyRetainedSyncResponse,
  readSyncBackupEvidence,
  buildSyncPlan,
  staleResultTargets,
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
    expect(plan.supported.map((item) => item.fdCode)).toEqual(["PL", "PPL", "PD", "SA", "BL1", "FL1", "DED", "CL"]);
    expect(plan.unsupported.map((item) => item.name)).toContain("Saudi Pro League");
    expect(plan.unsupported.map((item) => item.name)).toContain("Campeonato Brasileiro Série A");
    expect(plan.unsupported.map((item) => item.name)).toContain("FIFA World Cup");
    expect(plan.requests.some((request) => request.fdCode === "BSA")).toBe(false);
    expect(plan.requests.some((request) => request.fdCode === "ELC")).toBe(false);
    expect(plan.estimatedRequests).toBe(24);
    expect(plan.dryRun).toBe(true);
  });

  it("picks free-list competitions that still have a recent scheduled kickoff", () => {
    const targets = staleResultTargets([
      { slug: "bundesliga", stale: 4 },
      { slug: "serie-a", stale: 1 },
      { slug: "saudi-pro-league", stale: 9 },
      { slug: "fifa-world-cup", stale: 3 },
      { slug: "premier-league", stale: 0 },
    ], now);
    expect(targets).toEqual(["bundesliga", "serie-a"]);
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
      resolveTeam: async (id) => (id === "9" ? { id: null, reason: "unresolved_team" } : { id: `team-${id}`, reason: "mapped" }),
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
    expect(classifyTeamLookup({ mapped: false, exactNameMatches: 2, countryVerified: true }).reason).toBe("ambiguous_team");
    expect(classifyTeamLookup({ mapped: false, exactNameMatches: 1, countryVerified: false }).reason).toBe("name_only_not_accepted");
    expect(classifyTeamLookup({ mapped: false, exactNameMatches: 0, countryVerified: false }).action).toBe("create");
    expect(classifyTeamLookup({ mapped: true, exactNameMatches: 0, countryVerified: false }).reason).toBe("mapped");
    expect(officialStandingGroups({ standings: [{ type: "TOTAL", group: "GROUP_A", table: [{ position: 1, team: { id: 10 }, points: 3 }] }, { type: "HOME", table: [{ position: 1, team: { id: 10 } }] }] }).ok && officialStandingGroups({ standings: [{ type: "TOTAL", group: "GROUP_A", table: [{ position: 1, team: { id: 10 }, points: 3 }] }] })).toBeTruthy();
    const groups = officialStandingGroups({ standings: [{ stage: "KNOCKOUT", type: "TOTAL" }] });
    expect(groups.ok).toBe(false);
    expect(readPostMigrationRecovery(
      { objectKey: "postgres/2026-12-12/phase16a3-post-migration.dump", sha256: "01b0d2a03579538f3c9282df5deeb6c52e0e9802ad482d8aa90a52da1abe255f" },
      { dumpSha256: "01b0d2a03579538f3c9282df5deeb6c52e0e9802ad482d8aa90a52da1abe255f", cleanRestoreVerified: true, restoreErrors: 0, database: "football_hub_postmigration_20261212", matches: 17817, migrationHashes: ["dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be", "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb", "73ca31325ccdfceaebaf31960201010ff424e98e22ff1d9a45ba140e63a83625", "0a6cd528d7b87175cffb8af89cec9a675d92cb153958c6bf11752bce62b4ea73"] },
    ).backupRecoverable).toBe(true);
  });

  it("keeps production authorization, checkpoints, capacity, and replay separate", async () => {
    expect(assertSyncApproval("OWNER_FOOTBALL_SYNC_PRODUCTION_OK").ok).toBe(false);
    expect(assertSyncProductionApproval("OWNER_FOOTBALL_SYNC_OK").ok).toBe(false);
    expect(assertSyncProductionApproval("OWNER_FOOTBALL_SYNC_PRODUCTION_OK").ok).toBe(true);
    expect(syncCheckpointFile("production")).not.toBe(syncCheckpointFile("isolated_test"));
    expect(assertSyncProductionHost({ hostFingerprint: "ep-blue-frog-bi1rmaxd.example", databaseName: "neondb" }).ok).toBe(true);
    expect(assertSyncProductionHost({ hostFingerprint: "ep-holy-rice-bimtgatl.example", databaseName: "neondb" }).ok).toBe(false);
    const blocked = assessSyncApply({ token: "OWNER_FOOTBALL_SYNC_PRODUCTION_OK", target: "production", branchOk: true, backupRecoverable: true, quotaAvailable: true });
    expect(blocked.blockers).toContain("capacity_not_accepted");
    const completedId = buildSyncPlan({ mode: "results", now, competition: "PL", requestLimit: 1 }).requests[0]!.id;
    const productionPlan = buildSyncPlan({ mode: "results", now, competition: "PL", requestLimit: 1, completed: [] });
    expect(productionPlan.requests.map((request) => request.id)).toContain(completedId);
    const retained = buildRetainedSyncResponse({
      requestId: completedId,
      provider: "football_data",
      retrievedAt: "2026-12-06T00:00:00.000Z",
      payload: { "X-Auth-Token": "secret-value", matches: [{ id: 1 }] },
    });
    expect(JSON.stringify(retained)).not.toContain("secret-value");
    expect(verifyRetainedSyncResponse(retained).ok).toBe(true);
    const result = await executeCurrentSeasonSync({
      requests: [productionPlan.requests[0]!],
      quotaRemaining: 1,
      maxInserts: 0,
      fetch: async () => ({ matches: [{ id: 1, status: "SCHEDULED", utcDate: "2026-12-20T15:00:00Z", homeTeam: { id: 1 }, awayTeam: { id: 2 } }] }),
      loadStored: async () => null,
      resolveTeam: async () => ({ id: "team-1", reason: "mapped" }),
      persist: async () => { throw new Error("insert_not_allowed"); },
    });
    expect(result.outcomes[0]?.reason).toBe("new_match_limit");
    expect(result.requestsUsed).toBe(1);
    expect(PRODUCTION_NEW_MATCH_LIMIT).toBe(50);
  });

  it("reads a provider match list through the existing normalizer", () => {
    const rows = readFootballDataMatches({
      matches: [{ id: 9, status: "FINISHED", score: { fullTime: { home: 1, away: 0 } } }],
    });
    expect(rows).toEqual([{ externalId: "9", status: "finished", homeFt: 1, awayFt: 0 }]);
  });
});
