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
  backupRecoverable: boolean;
  backupWaiverApproved?: boolean;
  providerCapabilityVerified: boolean;
  quotaAvailable: boolean;
  durableSqlStore: boolean;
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
    "batch_size",
    input.batchSize > 0 && input.batchSize <= input.maxBatchSize,
    `Batch size ${input.batchSize} must be <= ${input.maxBatchSize}`,
  );
  push(
    "max_requests",
    input.estimatedApiRequests <= input.maxApiRequests,
    `Estimated API requests ${input.estimatedApiRequests} exceed max ${input.maxApiRequests}`,
  );
  push(
    "max_records",
    input.estimatedRecords <= input.maxRecords,
    `Estimated records ${input.estimatedRecords} exceed max ${input.maxRecords}`,
  );
  push(
    "backup_or_waiver",
    input.backupRecoverable || Boolean(input.backupWaiverApproved),
    "Recoverable backup required (or explicit owner waiver)",
  );

  return { ok: checks.every((c) => c.ok), checks };
}
