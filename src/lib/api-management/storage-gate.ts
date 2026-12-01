import {
  evaluateStorageUsage,
  resolveStorageBudgetBytes,
  type StorageUsageEvaluation,
} from "@/lib/db/storage-budget";

/**
 * Phase 4 prepares enforcement interfaces for Phase 5/6 ingestion.
 * Does not delete data.
 */
export function evaluateApiStorageGate(
  usedBytes: number,
  configuredBudget?: number,
): StorageUsageEvaluation {
  return evaluateStorageUsage(
    usedBytes,
    resolveStorageBudgetBytes(configuredBudget),
  );
}

export function shouldRestrictNonessentialApiWork(
  evaluation: StorageUsageEvaluation,
): boolean {
  return !evaluation.allowNonessentialIngestion;
}

export function shouldRestrictBulkApiImports(
  evaluation: StorageUsageEvaluation,
): boolean {
  return !evaluation.allowOptionalBulkImports;
}
