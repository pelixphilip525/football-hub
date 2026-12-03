import { describe, expect, it } from "vitest";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";
import {
  assertAllPhase64d1Approvals,
  assertPhase64d1Approval,
} from "../scripts/phase64d1/approvals";
import {
  classifyStage,
  legIdentity,
  parseApiFootballScore,
  parseFootballDataScore,
  parseOpenFootballScore,
  seasonLabelFromSpan,
} from "../scripts/phase64d1/semantics";

describe("phase 6.4d.1", () => {
  it("rejects a Phase 6.4C token", () => {
    const prev = process.env.OWNER_PHASE64D1_API_APPROVAL_TOKEN;
    process.env.OWNER_PHASE64D1_API_APPROVAL_TOKEN = "OWNER_PHASE64C_API_OK";
    expect(() => assertPhase64d1Approval("api")).toThrow(/Fail-closed/);
    if (prev === undefined) delete process.env.OWNER_PHASE64D1_API_APPROVAL_TOKEN;
    else process.env.OWNER_PHASE64D1_API_APPROVAL_TOKEN = prev;
  });

  it("does not authorize domestic repairs from import approval", () => {
    const keys = [
      "OWNER_PHASE64D1_API_APPROVAL_TOKEN",
      "OWNER_PHASE64D1_IMPORT_APPROVAL_TOKEN",
      "OWNER_BACKUP_DUMP_APPROVAL",
      "OWNER_BACKUP_UPLOAD_APPROVAL",
    ] as const;
    const prev: Record<string, string | undefined> = {};
    for (const k of keys) prev[k] = process.env[k];
    process.env.OWNER_PHASE64D1_API_APPROVAL_TOKEN = "OWNER_PHASE64D1_API_OK";
    process.env.OWNER_PHASE64D1_IMPORT_APPROVAL_TOKEN = "OWNER_PHASE64D1_IMPORT_OK";
    process.env.OWNER_BACKUP_DUMP_APPROVAL = "YES";
    process.env.OWNER_BACKUP_UPLOAD_APPROVAL = "YES";
    const all = assertAllPhase64d1Approvals();
    expect(all.kickoffRepair).toBe("not_authorized");
    expect(all.resultReconciliation).toBe("not_authorized");
    expect(all.saudiSeasonMerge).toBe("not_authorized");
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  });

  it("keeps penalty shootout goals out of the regulation score", () => {
    const parsed = parseFootballDataScore({
      duration: "PENALTY_SHOOTOUT",
      regularTime: { home: 1, away: 1 },
      fullTime: { home: 5, away: 4 },
      extraTime: { home: 0, away: 0 },
      penalties: { home: 4, away: 3 },
    });
    expect(parsed.homeFt).toBe(1);
    expect(parsed.awayFt).toBe(1);
    expect(parsed.homeEt).toBe(1);
    expect(parsed.homePen).toBe(4);
    expect(parsed.regulationDraw).toBe(true);
    expect(parsed.homeFt).not.toBe(5);
  });

  it("stores extra time as the score after the added period, not the period goals alone", () => {
    const parsed = parseFootballDataScore({
      duration: "EXTRA_TIME",
      regularTime: { home: 3, away: 3 },
      extraTime: { home: 1, away: 0 },
      fullTime: { home: 4, away: 3 },
    });
    expect(parsed.homeFt).toBe(3);
    expect(parsed.homeEt).toBe(4);
    expect(parsed.awayEt).toBe(3);
    expect(parsed.homePen).toBeNull();
  });

  it("does not store an extra-time score that is below the regulation score", () => {
    const parsed = parseApiFootballScore({
      score: { fulltime: { home: 2, away: 1 }, extratime: { home: 1, away: 0 } },
    });
    expect(parsed.homeFt).toBe(2);
    expect(parsed.homeEt).toBeNull();
    expect(parsed.ambiguous).toBe(true);
  });

  it("treats a string-only OpenFootball score as ambiguous", () => {
    expect(parseOpenFootballScore("1-1 a.e.t.").ambiguous).toBe(true);
    expect(parseOpenFootballScore("1-1 a.e.t.").homeFt).toBeNull();
  });

  it("distinguishes league phase from a group and keeps two legs apart", () => {
    expect(classifyStage("League Phase")).toBe("league_phase");
    expect(classifyStage("Group A")).toBe("group");
    expect(classifyStage("Final")).toBe("final");
    const first = legIdentity({
      competition: "ucl",
      season: "2024/25",
      roundName: "Round of 16",
      home: "Arsenal",
      away: "Porto",
      date: "2025-03-11",
      externalId: "leg-1",
    });
    const second = legIdentity({
      competition: "ucl",
      season: "2024/25",
      roundName: "Round of 16",
      home: "Porto",
      away: "Arsenal",
      date: "2025-03-18",
      externalId: "leg-2",
    });
    expect(first).not.toBe(second);
  });

  it("maps a cross-calendar UEFA season only from observed kickoffs", () => {
    const ok = seasonLabelFromSpan(2024, ["2024-09-17T19:00:00.000Z", "2025-05-31T19:00:00.000Z"]);
    expect(ok.verified && ok.label).toBe("2024/25");
    expect(seasonLabelFromSpan(2026, ["2026-09-01T00:00:00.000Z"]).verified).toBe(false);
  });

  it("allows the new restore database and refuses primary", () => {
    expect(
      assertRestoreTargetGate({
        RESTORE_DATABASE_DIRECT_URL: "postgresql://u:p@ep-restore.example.com/neondb",
        DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
        TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
        RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
        RESTORE_DATABASE_NAME: "football_hub_phase64c_history_restore",
      }).ok,
    ).toBe(true);
    expect(
      assertRestoreTargetGate({
        RESTORE_DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
        DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
        TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
        RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
        RESTORE_DATABASE_NAME: "football_hub_phase64d1_restore",
      }).ok,
    ).toBe(false);
  });
});
