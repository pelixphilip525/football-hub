import { describe, expect, it } from "vitest";
import { checkPgTools } from "@/lib/ingestion/pg-tools";
import { buildIsolatedRestorePlan, buildPgDumpArgs } from "@/lib/ingestion/backup-ops";
import { buildBackupObjectKey } from "@/lib/ingestion/backup";
import { runImportPreflight } from "@/lib/ingestion/import-preflight";
import {
  buildPhase6InitialImportPlan,
  PHASE61_REPRESENTATIVE_FIXTURES,
} from "@/lib/ingestion/import-planner";
import { createMemoryStore } from "@/lib/api-management/store";
import { assertBackupsBucketPrivate } from "@/lib/storage/backup-upload";
import { R2_BUCKET_ACCESS } from "@/lib/storage/buckets";

describe("phase52 pg tools and backup builders", () => {
  it("reports tool probe without throwing", () => {
    const report = checkPgTools(18);
    expect(report.serverTargetMajor).toBe(18);
    expect(report.tools).toHaveLength(3);
    expect(report.installRequirements.length).toBeGreaterThan(0);
  });

  it("builds redacted-safe dump argv and restore plan", () => {
    const dump = buildPgDumpArgs({
      connectionString: "postgresql://u:p@host/db",
      outputPath: "out.dump",
    });
    expect(dump.args).toContain("--format=custom");
    expect(dump.args).toContain("--no-owner");
    expect(dump.args).toContain("--schema");
    const plan = buildIsolatedRestorePlan();
    expect(plan.requiresDisposableTargetApproval).toBe(true);
    expect(plan.failClosedRules.some((r) => r.includes("Never restore over primary"))).toBe(
      true,
    );
    const key = buildBackupObjectKey({
      at: new Date("2026-05-01T00:00:00Z"),
      label: "phase52",
      format: "pg_dump_custom",
    });
    expect(key.endsWith(".dump")).toBe(true);
    expect(key.startsWith("postgres/2026-05-01/")).toBe(true);
  });

  it("keeps backups bucket private", () => {
    expect(R2_BUCKET_ACCESS.backups).toBe("private");
    expect(() => assertBackupsBucketPrivate()).not.toThrow();
  });
});

describe("phase52 preflight and import plan", () => {
  it("accepts explicit waiver token only", () => {
    // Pretend SqlStore: durableSqlStore flag + no __memory marker
    const store = createMemoryStore() as ReturnType<typeof createMemoryStore> & {
      __memory?: boolean;
    };
    delete store.__memory;
    const ok = runImportPreflight({
      ownerApprovalToken: "OWNER",
      expectedApprovalToken: "OWNER",
      databaseTarget: "primary",
      store,
      durableSqlStore: true,
      providerCode: "openfootball",
      entityKinds: ["match", "club"],
      estimatedApiRequests: 2,
      maxApiRequests: 50,
      estimatedRecords: 400,
      maxRecords: 2000,
      batchSize: 40,
      maxBatchSize: 100,
      backupRecoverable: false,
      backupWaiverApproved: true,
      backupWaiverToken: "WAIVE-BACKUP",
      expectedBackupWaiverToken: "WAIVE-BACKUP",
      providerCapabilityVerified: true,
      quotaAvailable: true,
      schemaConstraintsSatisfied: true,
      storageProtectionOk: true,
      dependenciesReady: true,
    });
    expect(ok.ok).toBe(true);
  });

  it("documents Phase 6.1 OpenFootball PL 2024-25 plan", () => {
    expect(PHASE61_REPRESENTATIVE_FIXTURES.season).toBe("2024-25");
    expect(PHASE61_REPRESENTATIVE_FIXTURES.dataset).toContain("2024-25/en.1.json");
    expect(PHASE61_REPRESENTATIVE_FIXTURES.dataset).not.toContain("1-premierleague");
    const plan = buildPhase6InitialImportPlan();
    expect(plan.totals.estimatedApiRequests).toBeGreaterThan(10);
    expect(plan.totals.estimatedStorageBytes).toBeGreaterThan(500_000);
    expect(plan.steps.some((s) => s.id === "openfootball_pl_2024_25")).toBe(true);
  });
});
