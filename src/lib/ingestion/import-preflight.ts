/**
 * Fail-closed production import preflight for Phase 6 authorization gates.
 * Does not execute imports.
 */
import type { ApiManagementStore } from "@/lib/api-management/store";
import type { StorageGuard } from "./storage-guard";
import { SUPPORTED_ENTITY_KINDS } from "./persistence/production-writers";

export type ImportPreflightInput = {
  ownerApprovalToken?: string | null;
  expectedApprovalToken: string;
  databaseTarget: "primary" | "isolated_test" | "unknown";
  store: ApiManagementStore;
  storageGuard?: StorageGuard;
  providerCode: string;
  entityKinds: string[];
  estimatedApiRequests: number;
  maxApiRequests: number;
  estimatedRecords: number;
  maxRecords: number;
  batchSize: number;
  maxBatchSize: number;
  /**
   * True only when a recoverable pg_dump backup was uploaded and restore was
   * verified on an isolated disposable target (or owner explicitly waived).
   */
  backupRecoverable: boolean;
  /** Explicit owner waiver — never implied. Requires matching waiver token. */
  backupWaiverApproved?: boolean;
  backupWaiverToken?: string | null;
  expectedBackupWaiverToken?: string;
  providerCapabilityVerified: boolean;
  quotaAvailable: boolean;
  durableSqlStore: boolean;
  /** Primary schema constraints required for the import path (or SqlStore advisory path). */
  schemaConstraintsSatisfied: boolean;
  storageProtectionOk: boolean;
  dependenciesReady: boolean;
  /** PostgreSQL client tools available when claiming backupRecoverable without waiver. */
  pgToolsAvailable?: boolean;
};

export type PreflightCheck = {
  code: string;
  ok: boolean;
  message: string;
};

export type ImportPreflightResult = {
  ok: boolean;
  checks: PreflightCheck[];
};

const READY_NORMALIZERS = new Set([
  "api_football",
  "football_data",
  "openfootball",
  "wikidata",
]);

function backupGateOk(input: ImportPreflightInput): {
  recoverableOrWaiver: boolean;
  waiverExplicit: boolean;
  message: string;
} {
  if (input.backupRecoverable) {
    return {
      recoverableOrWaiver: true,
      waiverExplicit: true,
      message: "Recoverable backup + restore verification accepted",
    };
  }
  const expected = input.expectedBackupWaiverToken;
  const waiverExplicit =
    Boolean(input.backupWaiverApproved) &&
    Boolean(expected) &&
    Boolean(input.backupWaiverToken) &&
    input.backupWaiverToken === expected;
  return {
    recoverableOrWaiver: waiverExplicit,
    waiverExplicit,
    message: waiverExplicit
      ? "Explicit owner backup waiver accepted"
      : "Recoverable backup required, or explicit owner waiver token — never silent",
  };
}

export function runImportPreflight(input: ImportPreflightInput): ImportPreflightResult {
  const checks: PreflightCheck[] = [];
  const push = (code: string, ok: boolean, message: string) => {
    checks.push({ code, ok, message });
  };

  push(
    "owner_approval",
    Boolean(input.ownerApprovalToken) &&
      input.ownerApprovalToken === input.expectedApprovalToken,
    "Explicit owner approval token required",
  );
  push(
    "database_target",
    input.databaseTarget === "isolated_test" || input.databaseTarget === "primary",
    `Verified database target required (got ${input.databaseTarget})`,
  );
  push(
    "durable_sql_store",
    input.durableSqlStore && !(input.store as { __memory?: boolean }).__memory,
    "Durable SqlStore required — memory fallback forbidden",
  );
  push("quota_available", input.quotaAvailable, "Authorized quota must be available");
  push(
    "schema_constraints",
    input.schemaConstraintsSatisfied,
    "Required schema constraints / SqlStore advisory path must be satisfied",
  );
  push(
    "provider_capability",
    input.providerCapabilityVerified,
    "Provider capability must be verified",
  );
  push(
    "normalizer_ready",
    READY_NORMALIZERS.has(input.providerCode),
    `Normalizer readiness for ${input.providerCode}`,
  );

  const supported = new Set<string>(SUPPORTED_ENTITY_KINDS);
  const unsupported = input.entityKinds.filter((k) => !supported.has(k));
  push(
    "writers_ready",
    unsupported.length === 0,
    unsupported.length
      ? `Unsupported entity kinds: ${unsupported.join(", ")}`
      : "All requested entity writers are production-ready",
  );
  push(
    "dependencies_ready",
    input.dependenciesReady,
    "Dependency readiness required (countries → competitions → seasons → clubs → matches)",
  );
  push(
    "storage_protection",
    input.storageProtectionOk,
    "Storage protection / guard must pass",
  );

  push(
    "batch_size",
    input.batchSize > 0 && input.batchSize <= input.maxBatchSize,
    `Batch size ${input.batchSize} must be <= ${input.maxBatchSize}`,
  );
  push(
    "max_requests",
    input.estimatedApiRequests <= input.maxApiRequests,
    input.estimatedApiRequests <= input.maxApiRequests
      ? `Estimated API requests ${input.estimatedApiRequests} within max ${input.maxApiRequests}`
      : `Estimated API requests ${input.estimatedApiRequests} exceed max ${input.maxApiRequests}`,
  );
  push(
    "max_records",
    input.estimatedRecords <= input.maxRecords,
    input.estimatedRecords <= input.maxRecords
      ? `Estimated records ${input.estimatedRecords} within max ${input.maxRecords}`
      : `Estimated records ${input.estimatedRecords} exceed max ${input.maxRecords}`,
  );

  const backup = backupGateOk(input);
  push("backup_or_waiver", backup.recoverableOrWaiver, backup.message);
  push(
    "backup_waiver_not_silent",
    input.backupRecoverable || backup.waiverExplicit || !input.backupWaiverApproved,
    "Backup waiver must not be silent — token match required when approved",
  );
  if (input.backupRecoverable && input.pgToolsAvailable === false) {
    push(
      "pg_tools_for_recoverable_claim",
      false,
      "Cannot claim backupRecoverable when pg_dump/pg_restore/psql are unavailable",
    );
  }

  return { ok: checks.every((c) => c.ok), checks };
}
