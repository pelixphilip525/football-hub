/**
 * Free-tier Neon storage budget gates (planning defaults for future ingestion).
 * Does not delete data. Does not create additional Neon projects.
 */

export const DEFAULT_STORAGE_BUDGET_BYTES = 1_073_741_824; // 1 GiB planning default

export const STORAGE_THRESHOLDS = {
  informational: 0.6,
  warning: 0.75,
  restrictBulkImports: 0.85,
  stopNonessentialIngestion: 0.9,
} as const;

export type StorageGateLevel =
  | "ok"
  | "informational"
  | "warning"
  | "restrict_bulk_imports"
  | "stop_nonessential_ingestion";

export type StorageUsageEvaluation = {
  usedBytes: number;
  budgetBytes: number;
  ratio: number;
  percent: number;
  level: StorageGateLevel;
  allowOptionalBulkImports: boolean;
  allowNonessentialIngestion: boolean;
};

export function resolveStorageBudgetBytes(
  configured: number | undefined = undefined,
): number {
  if (configured !== undefined && Number.isFinite(configured) && configured > 0) {
    return Math.floor(configured);
  }
  return DEFAULT_STORAGE_BUDGET_BYTES;
}

export function evaluateStorageUsage(
  usedBytes: number,
  budgetBytes: number = DEFAULT_STORAGE_BUDGET_BYTES,
): StorageUsageEvaluation {
  const safeUsed = Math.max(0, usedBytes);
  const safeBudget = Math.max(1, budgetBytes);
  const ratio = safeUsed / safeBudget;
  let level: StorageGateLevel = "ok";
  if (ratio >= STORAGE_THRESHOLDS.stopNonessentialIngestion) {
    level = "stop_nonessential_ingestion";
  } else if (ratio >= STORAGE_THRESHOLDS.restrictBulkImports) {
    level = "restrict_bulk_imports";
  } else if (ratio >= STORAGE_THRESHOLDS.warning) {
    level = "warning";
  } else if (ratio >= STORAGE_THRESHOLDS.informational) {
    level = "informational";
  }

  return {
    usedBytes: safeUsed,
    budgetBytes: safeBudget,
    ratio,
    percent: Math.round(ratio * 10_000) / 100,
    level,
    allowOptionalBulkImports: ratio < STORAGE_THRESHOLDS.restrictBulkImports,
    allowNonessentialIngestion:
      ratio < STORAGE_THRESHOLDS.stopNonessentialIngestion,
  };
}
