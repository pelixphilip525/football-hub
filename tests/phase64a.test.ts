import { describe, expect, it } from "vitest";
import { bulkPersistMatches } from "@/lib/ingestion/persistence/bulk-match-persist";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";
import {
  assertPhase64aApproval,
  assertAllPhase64aApprovals,
} from "../scripts/phase64a/approvals";
import { classifyWriteRetry } from "@/lib/ingestion/resume";
import { CALCULATED_TABLE_WARNINGS } from "@/lib/ingestion/derived-match-stats";

describe("phase 6.4a helpers", () => {
  it("allows football_hub_phase63c4c_restore and football_hub_phase64a_restore", () => {
    for (const name of [
      "football_hub_phase63c4c_restore",
      "football_hub_phase64a_restore",
      "football_hub_phase64a_restore_b",
    ]) {
      const gate = assertRestoreTargetGate({
        RESTORE_DATABASE_DIRECT_URL: "postgresql://u:p@ep-restore.example.com/neondb",
        DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
        TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
        RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
        RESTORE_DATABASE_NAME: name,
      });
      expect(gate.ok).toBe(true);
    }
  });

  it("rejects reused 6.3C.4C approval tokens", () => {
    const prev = process.env.OWNER_PHASE64A_API_APPROVAL_TOKEN;
    process.env.OWNER_PHASE64A_API_APPROVAL_TOKEN = "OWNER_PHASE63C4C_API_OK";
    expect(() => assertPhase64aApproval("api")).toThrow(/Fail-closed/);
    if (prev === undefined) delete process.env.OWNER_PHASE64A_API_APPROVAL_TOKEN;
    else process.env.OWNER_PHASE64A_API_APPROVAL_TOKEN = prev;
  });

  it("accepts 6.4A tokens and rejects 6.3 tokens in all-approvals", () => {
    const keys = [
      "OWNER_PHASE64A_API_APPROVAL_TOKEN",
      "OWNER_PHASE64A_IMPORT_APPROVAL_TOKEN",
      "OWNER_BACKUP_DUMP_APPROVAL",
      "OWNER_BACKUP_UPLOAD_APPROVAL",
    ] as const;
    const prev: Record<string, string | undefined> = {};
    for (const k of keys) prev[k] = process.env[k];
    process.env.OWNER_PHASE64A_API_APPROVAL_TOKEN = "OWNER_PHASE64A_API_OK";
    process.env.OWNER_PHASE64A_IMPORT_APPROVAL_TOKEN = "OWNER_PHASE64A_IMPORT_OK";
    process.env.OWNER_BACKUP_DUMP_APPROVAL = "YES";
    process.env.OWNER_BACKUP_UPLOAD_APPROVAL = "YES";
    expect(assertAllPhase64aApprovals().api).toBe("OWNER_PHASE64A_API_OK");
    process.env.OWNER_PHASE64A_API_APPROVAL_TOKEN = "OWNER_PHASE63C4C_API_OK";
    expect(() => assertAllPhase64aApprovals()).toThrow(/Fail-closed/);
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  });

  it("returns empty bulk match result without SQL", async () => {
    const fake = { begin: async () => undefined } as unknown as import("postgres").Sql;
    const empty = await bulkPersistMatches({ sql: fake, rows: [] });
    expect(empty.examined).toBe(0);
    expect(empty.sqlRoundTrips).toBe(0);
  });

  it("defers unknown kickoff without provider id", async () => {
    const fake = { begin: async () => undefined } as unknown as import("postgres").Sql;
    const r = await bulkPersistMatches({
      sql: fake,
      rows: [
        {
          competitionSeasonId: "s",
          homeTeamId: "h",
          awayTeamId: "a",
          kickoffPrecision: "unknown",
        },
      ],
    });
    expect(r.deferred[0]?.reason).toBe("unknown_kickoff_without_provider_id");
    expect(r.sqlRoundTrips).toBe(0);
  });

  it("labels calculated tables as unofficial", () => {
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
    expect(
      classifyWriteRetry({
        error: new Error("CONNECT_TIMEOUT"),
        durableCheckpointCompleted: true,
        durableRowVerified: null,
      }),
    ).toBe("skip_already_committed");
  });
});
