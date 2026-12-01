import { describe, expect, it } from "vitest";
import {
  assertIsolatedTestBranchGate,
  parseEndpointIdentity,
} from "@/lib/db/test-branch";

describe("Phase 3.2 isolated test branch gate", () => {
  it("parses endpoint identity without exposing credentials", () => {
    const id = parseEndpointIdentity(
      "postgresql://user:secret@ep-test-branch-abc.neon.tech/neondb?sslmode=require",
    );
    expect(id.hostFingerprint).toContain("ep-test-branch-abc.neon.tech");
    expect(id.databaseName).toBe("neondb");
    expect(JSON.stringify(id)).not.toContain("secret");
    expect(JSON.stringify(id)).not.toContain("user");
  });

  it("fails closed when test URLs are missing", () => {
    const result = assertIsolatedTestBranchGate({
      DATABASE_URL: "postgresql://u:p@ep-prod-pooler.neon.tech/neondb",
      DATABASE_DIRECT_URL: "postgresql://u:p@ep-prod.neon.tech/neondb",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("missing_test_urls");
  });

  it("fails closed when test endpoint matches production", () => {
    const result = assertIsolatedTestBranchGate({
      DATABASE_URL: "postgresql://u:p@ep-prod-pooler.neon.tech/neondb",
      DATABASE_DIRECT_URL: "postgresql://u:p@ep-prod.neon.tech/neondb",
      TEST_DATABASE_URL: "postgresql://u:p@ep-prod-pooler.neon.tech/neondb",
      TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-prod.neon.tech/neondb",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("test_equals_production");
  });

  it("accepts distinct test branch endpoints", () => {
    const result = assertIsolatedTestBranchGate({
      DATABASE_URL: "postgresql://u:p@ep-prod-pooler.neon.tech/neondb",
      DATABASE_DIRECT_URL: "postgresql://u:p@ep-prod.neon.tech/neondb",
      TEST_DATABASE_URL:
        "postgresql://u:p@ep-phase3-migration-test-pooler.neon.tech/neondb",
      TEST_DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-phase3-migration-test.neon.tech/neondb",
      TEST_NEON_BRANCH_NAME: "phase3-migration-test",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.expectedBranchName).toBe("phase3-migration-test");
      expect(result.testDirect.hostFingerprint).toContain("phase3-migration-test");
    }
  });
});
