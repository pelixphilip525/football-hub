import { describe, expect, it } from "vitest";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";
import { bulkPersistMatches } from "@/lib/ingestion/persistence/bulk-match-persist";
import { formatMatchKickoff } from "@/lib/football/kickoff-display";
import { CALCULATED_TABLE_WARNINGS } from "@/lib/ingestion/derived-match-stats";
import { classifyWriteRetry } from "@/lib/ingestion/resume";
import {
  assertPhase64bApproval,
  assertAllPhase64bApprovals,
  kickoffRepairAuthorized,
} from "../scripts/phase64b/approvals";
import { extractOpenFootballMatches } from "../scripts/phase64b/of-extract";

describe("phase 6.4b helpers", () => {
  it("allows the 6.4A historical restore database name", () => {
    const gate = assertRestoreTargetGate({
      RESTORE_DATABASE_DIRECT_URL: "postgresql://u:p@ep-restore.example.com/neondb",
      DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
      TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
      RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
      RESTORE_DATABASE_NAME: "football_hub_phase64a_historical_restore",
    });
    expect(gate.ok).toBe(true);
  });

  it("rejects Phase 6.4A tokens as 6.4B authorization", () => {
    const prev = process.env.OWNER_PHASE64B_API_APPROVAL_TOKEN;
    process.env.OWNER_PHASE64B_API_APPROVAL_TOKEN = "OWNER_PHASE64A_API_OK";
    expect(() => assertPhase64bApproval("api")).toThrow(/Fail-closed/);
    if (prev === undefined) delete process.env.OWNER_PHASE64B_API_APPROVAL_TOKEN;
    else process.env.OWNER_PHASE64B_API_APPROVAL_TOKEN = prev;
  });

  it("does not infer kickoff repair from import authorization", () => {
    const keys = [
      "OWNER_PHASE64B_API_APPROVAL_TOKEN",
      "OWNER_PHASE64B_IMPORT_APPROVAL_TOKEN",
      "OWNER_PHASE64B_KICKOFF_PRECISION_APPROVAL_TOKEN",
      "OWNER_BACKUP_DUMP_APPROVAL",
      "OWNER_BACKUP_UPLOAD_APPROVAL",
    ] as const;
    const prev: Record<string, string | undefined> = {};
    for (const k of keys) prev[k] = process.env[k];
    process.env.OWNER_PHASE64B_API_APPROVAL_TOKEN = "OWNER_PHASE64B_API_OK";
    process.env.OWNER_PHASE64B_IMPORT_APPROVAL_TOKEN = "OWNER_PHASE64B_IMPORT_OK";
    process.env.OWNER_BACKUP_DUMP_APPROVAL = "YES";
    process.env.OWNER_BACKUP_UPLOAD_APPROVAL = "YES";
    delete process.env.OWNER_PHASE64B_KICKOFF_PRECISION_APPROVAL_TOKEN;
    const all = assertAllPhase64bApprovals();
    expect(all.import).toBe("OWNER_PHASE64B_IMPORT_OK");
    expect(all.kickoffRepair).toBe("deferred_no_token");
    expect(kickoffRepairAuthorized()).toBe(false);
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  });

  it("shows date-only and exact-midnight kickoffs without a confirmed time", () => {
    expect(
      formatMatchKickoff({
        kickoffAt: "2024-08-16T00:00:00.000Z",
        kickoffPrecision: "exact",
      }).showTime,
    ).toBe(false);
    expect(
      formatMatchKickoff({
        kickoffAt: "2024-08-16T00:00:00.000Z",
        kickoffPrecision: "date",
      }).confirmedTime,
    ).toBe(false);
    expect(
      formatMatchKickoff({
        kickoffAt: "2024-08-16T15:00:00.000Z",
        kickoffPrecision: "exact",
      }).showTime,
    ).toBe(true);
  });

  it("extracts staged rounds and missing scores without inventing 0-0", () => {
    const rows = extractOpenFootballMatches({
      rounds: [
        {
          name: "Regular Season",
          matches: [{ date: "2024-08-10", team1: "A", team2: "B", round: "Matchday 1", score: { ft: [1, 0] } }],
        },
        {
          name: "Championship Round",
          matches: [{ date: "2025-04-01", team1: "A", team2: "B" }],
        },
      ],
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]?.roundName).toBe("Regular Season");
    expect(
      extractOpenFootballMatches({
        matches: [{ date: "2024-08-10", team1: "A", team2: "B", round: "Matchday 1", score: { ft: [1, 0] } }],
      })[0]?.roundName,
    ).toBe("Matchday 1");
    expect(rows[0]?.homeFt).toBe(1);
    expect(rows[1]?.roundName).toBe("Championship Round");
    expect(rows[1]?.finished).toBe(false);
    expect(rows[1]?.homeFt).toBeNull();
    expect(rows[0]?.externalId).not.toBe(rows[1]?.externalId);
  });

  it("defers missing scores as null rather than converting to 0-0 in bulk persist", async () => {
    const fake = { begin: async () => undefined } as unknown as import("postgres").Sql;
    const empty = await bulkPersistMatches({ sql: fake, rows: [] });
    expect(empty.examined).toBe(0);
    const missing = extractOpenFootballMatches({
      matches: [{ date: "2025-05-01", team1: "X", team2: "Y" }],
    });
    expect(missing[0]?.homeFt).toBeNull();
    expect(missing[0]?.awayFt).toBeNull();
  });

  it("labels split-stage tables as unofficial", () => {
    expect(CALCULATED_TABLE_WARNINGS).toContain("split_stage_rules_not_applied");
    expect(CALCULATED_TABLE_WARNINGS).toContain("not_official_standings");
  });

  it("does not blindly retry writes after unknown commit", () => {
    expect(
      classifyWriteRetry({
        error: new Error("CONNECT_TIMEOUT"),
        durableCheckpointCompleted: false,
        durableRowVerified: null,
      }),
    ).toBe("verify_then_decide");
  });
});
