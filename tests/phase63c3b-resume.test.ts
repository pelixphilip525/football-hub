import { describe, expect, it } from "vitest";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";
import {
  checkpointWorkload,
  classifyPostImportBackupFailure,
  classifyWriteRetry,
  isTransientConnectError,
  shouldSkipCompletedClub,
  withReadRetry,
} from "@/lib/ingestion/resume";

describe("phase 6.3c.3b checkpoint resume", () => {
  it("skips clubs whose durable checkpoint is completed", () => {
    const completed = new Set(["phase63c3b_leverkusen", "phase63c3b_monaco"]);
    expect(
      shouldSkipCompletedClub({
        completedWorkloads: completed,
        clubKey: "leverkusen",
        prefix: "phase63c3b_",
      }),
    ).toBe(true);
    expect(
      shouldSkipCompletedClub({
        completedWorkloads: completed,
        clubKey: "flamengo",
        prefix: "phase63c3b_",
      }),
    ).toBe(false);
    expect(checkpointWorkload("phase63c3b_", "al_hilal")).toBe(
      "phase63c3b_al_hilal",
    );
  });

  it("classifies CONNECT_TIMEOUT as transient", () => {
    expect(
      isTransientConnectError({
        message: "write CONNECT_TIMEOUT ep-blue-frog:5432",
        code: "CONNECT_TIMEOUT",
      }),
    ).toBe(true);
    expect(isTransientConnectError(new Error("syntax error"))).toBe(false);
  });

  it("does not retry writes after a completed checkpoint (timeout after final club)", () => {
    expect(
      classifyWriteRetry({
        error: { message: "CONNECT_TIMEOUT", code: "CONNECT_TIMEOUT" },
        durableCheckpointCompleted: true,
        durableRowVerified: null,
      }),
    ).toBe("skip_already_committed");
  });

  it("requires verification when snapshot times out with unknown commit", () => {
    expect(
      classifyWriteRetry({
        error: { message: "CONNECT_TIMEOUT", code: "CONNECT_TIMEOUT" },
        durableCheckpointCompleted: false,
        durableRowVerified: null,
      }),
    ).toBe("verify_then_decide");
  });

  it("retries read-only work after reconnect", async () => {
    let n = 0;
    const value = await withReadRetry({
      attempts: 3,
      reconnect: async () => undefined,
      run: async () => {
        n += 1;
        if (n < 2) {
          const err = new Error("CONNECT_TIMEOUT");
          (err as { code?: string }).code = "CONNECT_TIMEOUT";
          throw err;
        }
        return "ok";
      },
    });
    expect(value).toBe("ok");
    expect(n).toBe(2);
  });

  it("prevents duplicate skip when checkpoint completed even if rows exist", () => {
    expect(
      classifyWriteRetry({
        error: new Error("CONNECT_TIMEOUT"),
        durableCheckpointCompleted: true,
        durableRowVerified: true,
      }),
    ).toBe("skip_already_committed");
  });

  it("retries write only after durable state proves the commit did not land", () => {
    expect(
      classifyWriteRetry({
        error: { message: "CONNECT_TIMEOUT", code: "CONNECT_TIMEOUT" },
        durableCheckpointCompleted: false,
        durableRowVerified: false,
      }),
    ).toBe("retry_write");
  });

  it("does not re-import clubs when backup fails after successful checkpoints", () => {
    const decision = classifyPostImportBackupFailure({
      completedClubCheckpoints: 10,
      backupOk: false,
    });
    expect(decision.importDurable).toBe(true);
    expect(decision.backupRecoverable).toBe(false);
    expect(decision.retryImport).toBe(false);
  });
});

describe("phase 6.3c.3b restore allowlist", () => {
  it("allows football_hub_phase63c3b_restore", () => {
    const gate = assertRestoreTargetGate({
      RESTORE_DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-restore.example.com/neondb",
      DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
      TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
      RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
      RESTORE_DATABASE_NAME: "football_hub_phase63c3b_restore",
    });
    expect(gate.ok).toBe(true);
    if (gate.ok) {
      expect(gate.expectedDatabaseName).toBe("football_hub_phase63c3b_restore");
    }
  });
});
