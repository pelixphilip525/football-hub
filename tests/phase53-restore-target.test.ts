import { describe, expect, it } from "vitest";
import {
  assertRestoreTargetGate,
  withDatabaseName,
} from "@/lib/ingestion/restore-target";

describe("phase53 restore target gate", () => {
  const base = {
    DATABASE_DIRECT_URL:
      "postgresql://u:p@ep-blue-frog.example.neon.tech/neondb?sslmode=require",
    TEST_DATABASE_DIRECT_URL:
      "postgresql://u:p@ep-dark-tooth.example.neon.tech/neondb?sslmode=require",
    RESTORE_DATABASE_DIRECT_URL:
      "postgresql://u:p@ep-tiny-waterfall.example.neon.tech/neondb?sslmode=require",
    RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
    RESTORE_DATABASE_NAME: "football_hub_restore_verify",
  };

  it("passes when restore host differs from primary and test", () => {
    const gate = assertRestoreTargetGate(base);
    expect(gate.ok).toBe(true);
    if (gate.ok) {
      expect(gate.restore.databaseName).toBe("football_hub_restore_verify");
      expect(gate.restore.hostFingerprint).toContain("tiny-waterfall");
    }
  });

  it("fail-closes when restore host equals production", () => {
    const gate = assertRestoreTargetGate({
      ...base,
      RESTORE_DATABASE_DIRECT_URL: base.DATABASE_DIRECT_URL,
    });
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.code).toBe("admin_equals_production");
  });

  it("fail-closes when restore host equals TEST", () => {
    const gate = assertRestoreTargetGate({
      ...base,
      RESTORE_DATABASE_DIRECT_URL: base.TEST_DATABASE_DIRECT_URL,
    });
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.code).toBe("admin_equals_test");
  });

  it("rewrites database name without exposing credentials in helpers", () => {
    const rewritten = withDatabaseName(
      base.RESTORE_DATABASE_DIRECT_URL!,
      "football_hub_restore_verify",
    );
    expect(rewritten).toContain("/football_hub_restore_verify");
    expect(rewritten).not.toContain("/neondb?");
  });
});
