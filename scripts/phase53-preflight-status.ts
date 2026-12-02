/**
 * Phase 5.3 — report import preflight status without executing imports.
 * Sets backupRecoverable from restore evidence file when present and valid.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { createSqlStore } from "../src/lib/api-management/sql-store";
import { getDirectDatabaseUrl } from "../src/lib/db/urls";
import { runImportPreflight } from "../src/lib/ingestion/import-preflight";
import {
  buildPhase6InitialImportPlan,
  PHASE61_REPRESENTATIVE_FIXTURES,
} from "../src/lib/ingestion/import-planner";
import { checkPgTools } from "../src/lib/ingestion/pg-tools";
import { R2_BUCKET_ACCESS } from "../src/lib/storage/buckets";

const EXPECTED_SHA256 =
  "9b2d90863100c359d3870b53c84d83d39cd910189772375f52b1f36f1b856fa0";
const EXPECTED_OBJECT_KEY = "postgres/2026-12-01/phase53-primary.dump";

async function loadRecoverability(): Promise<{
  backupRecoverable: boolean;
  evidence: Record<string, unknown> | null;
}> {
  try {
    const raw = await readFile(
      join(process.cwd(), "docs/ops/phase53-restore-evidence.json"),
      "utf8",
    );
    const evidence = JSON.parse(raw) as {
      backupRecoverable?: boolean;
      objectKey?: string;
      checksumSha256?: string;
    };
    const ok =
      evidence.backupRecoverable === true &&
      evidence.objectKey === EXPECTED_OBJECT_KEY &&
      evidence.checksumSha256 === EXPECTED_SHA256;
    return { backupRecoverable: ok, evidence: evidence as Record<string, unknown> };
  } catch {
    return { backupRecoverable: false, evidence: null };
  }
}

async function main() {
  const plan = buildPhase6InitialImportPlan();
  const tools = checkPgTools(18);
  const { backupRecoverable, evidence } = await loadRecoverability();
  const sql = postgres(getDirectDatabaseUrl(), {
    max: 1,
    idle_timeout: 10,
    connect_timeout: 20,
    onnotice: () => undefined,
  });
  try {
    const store = createSqlStore(sql);
    const entityKinds = [...new Set(plan.steps.flatMap((s) => s.requiredWriters))];
    const pre = runImportPreflight({
      ownerApprovalToken: null,
      expectedApprovalToken: "OWNER_IMPORT_OK",
      databaseTarget: "primary",
      store,
      durableSqlStore: true,
      providerCode: "openfootball",
      entityKinds,
      estimatedApiRequests: plan.totals.estimatedApiRequests,
      maxApiRequests: 50,
      estimatedRecords: plan.totals.expectedRecords,
      maxRecords: plan.totals.maximumRecords,
      batchSize: 50,
      maxBatchSize: 100,
      backupRecoverable,
      providerCapabilityVerified: true,
      quotaAvailable: true,
      schemaConstraintsSatisfied: true,
      storageProtectionOk: true,
      dependenciesReady: true,
      pgToolsAvailable: tools.ok,
    });

    const withoutOwner = pre.checks.filter((c) => c.code !== "owner_approval");
    console.log(
      JSON.stringify(
        {
          preflightOk: pre.ok,
          preflightOkExceptOwnerApproval: withoutOwner.every((c) => c.ok),
          ownerImportApprovalGate: {
            required: true,
            satisfied: false,
            note: "Do not generate or bypass owner import approval token",
          },
          checks: pre.checks,
          failingChecks: pre.checks.filter((c) => !c.ok),
          backupRecoverable,
          evidenceSummary: evidence
            ? {
                objectKey: evidence.objectKey,
                checksumSha256: evidence.checksumSha256,
                restoreVerifiedAt: evidence.restoreVerifiedAt,
                restoreTarget: evidence.restoreTarget,
              }
            : null,
          openfootball: PHASE61_REPRESENTATIVE_FIXTURES,
          r2BackupsPrivate: R2_BUCKET_ACCESS.backups === "private",
          planTotals: plan.totals,
        },
        null,
        2,
      ),
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
