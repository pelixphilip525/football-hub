import { describe, expect, it } from "vitest";
import {
  assertTargetNotProduction,
  openPrimaryAndTestTargets,
} from "@/lib/db/target-client";
import { parseEndpointIdentity } from "@/lib/db/test-branch";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";

describe("phase 6.2 database target isolation", () => {
  it("allows phase611 restore database name on restore branch", () => {
    const gate = assertRestoreTargetGate({
      DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-blue-frog.example.neon.tech/neondb?sslmode=require",
      TEST_DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-dark-tooth.example.neon.tech/neondb?sslmode=require",
      RESTORE_DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-tiny-waterfall.example.neon.tech/neondb?sslmode=require",
      RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
      RESTORE_DATABASE_NAME: "football_hub_phase611_restore",
    });
    expect(gate.ok).toBe(true);
    if (gate.ok) {
      expect(gate.expectedDatabaseName).toBe("football_hub_phase611_restore");
    }
  });

  it("allows phase62 restore database name on restore branch", () => {
    const gate = assertRestoreTargetGate({
      DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-blue-frog.example.neon.tech/neondb?sslmode=require",
      TEST_DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-dark-tooth.example.neon.tech/neondb?sslmode=require",
      RESTORE_DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-tiny-waterfall.example.neon.tech/neondb?sslmode=require",
      RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
      RESTORE_DATABASE_NAME: "football_hub_phase62_restore",
    });
    expect(gate.ok).toBe(true);
    if (gate.ok) {
      expect(gate.expectedDatabaseName).toBe("football_hub_phase62_restore");
    }
  });

  it("rejects unknown restore database names", () => {
    const gate = assertRestoreTargetGate({
      DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-blue-frog.example.neon.tech/neondb?sslmode=require",
      TEST_DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-dark-tooth.example.neon.tech/neondb?sslmode=require",
      RESTORE_DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-tiny-waterfall.example.neon.tech/neondb?sslmode=require",
      RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
      RESTORE_DATABASE_NAME: "neondb",
    });
    expect(gate.ok).toBe(false);
  });

  it("assertTargetNotProduction fails closed on matching hosts", () => {
    const a = parseEndpointIdentity(
      "postgresql://u:p@ep-prod.example.neon.tech/neondb",
    );
    const b = parseEndpointIdentity(
      "postgresql://u:p@ep-prod-pooler.example.neon.tech/neondb",
    );
    expect(() => assertTargetNotProduction(a, b, "test")).toThrow(/production/);
  });

  it("opens primary and TEST handles in the same process without env mutation", async () => {
    if (
      !process.env.DATABASE_URL?.trim() ||
      !process.env.DATABASE_DIRECT_URL?.trim() ||
      !process.env.TEST_DATABASE_URL?.trim() ||
      !process.env.TEST_DATABASE_DIRECT_URL?.trim()
    ) {
      return;
    }
    const beforeUrl = process.env.DATABASE_URL;
    const beforeDirect = process.env.DATABASE_DIRECT_URL;
    const { primary, test } = openPrimaryAndTestTargets();
    try {
      expect(primary.identity.hostFingerprint).not.toBe(test.identity.hostFingerprint);
      const p = await primary.sql`select current_database() as db`;
      const t = await test.sql`select current_database() as db`;
      expect(String(p[0]?.db)).toBeTruthy();
      expect(String(t[0]?.db)).toBeTruthy();
      // Global env must remain unchanged by openPrimaryAndTestTargets
      expect(process.env.DATABASE_URL).toBe(beforeUrl);
      expect(process.env.DATABASE_DIRECT_URL).toBe(beforeDirect);
    } finally {
      await primary.end();
      await test.end();
    }
  });
});
