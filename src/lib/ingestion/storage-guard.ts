/**
 * Ingestion preflight storage checks with cached measurements.
 */
import {
  evaluateApiStorageGate,
  shouldRestrictBulkApiImports,
  shouldRestrictNonessentialApiWork,
} from "@/lib/api-management/storage-gate";
import type { StorageUsageEvaluation } from "@/lib/db/storage-budget";

export type StorageMeasurement = {
  databaseBytes: number;
  measuredAtMs: number;
};

export type StorageGuardOptions = {
  budgetBytes: number;
  refreshIntervalMs?: number;
  measure: () => Promise<number>;
  now?: () => number;
};

export type IngestionStorageDecision = {
  allowed: boolean;
  reason?: string;
  gate: StorageUsageEvaluation;
  restrictNonessential: boolean;
  restrictBulk: boolean;
  evaluation: StorageUsageEvaluation;
};

const DEFAULT_REFRESH_MS = 60_000;

export function createStorageGuard(options: StorageGuardOptions) {
  const refreshIntervalMs = options.refreshIntervalMs ?? DEFAULT_REFRESH_MS;
  const now = options.now ?? (() => Date.now());
  let cache: StorageMeasurement | null = null;

  async function getBytes(force = false): Promise<number> {
    const t = now();
    if (!force && cache && t - cache.measuredAtMs < refreshIntervalMs) {
      return cache.databaseBytes;
    }
    const databaseBytes = await options.measure();
    cache = { databaseBytes, measuredAtMs: t };
    return databaseBytes;
  }

  async function evaluate(input?: {
    essential?: boolean;
    estimatedBatchGrowthBytes?: number;
    forceRefresh?: boolean;
  }): Promise<IngestionStorageDecision> {
    const bytes = await getBytes(input?.forceRefresh);
    const projected = bytes + (input?.estimatedBatchGrowthBytes ?? 0);
    const gate = evaluateApiStorageGate(projected, options.budgetBytes);
    const restrictNonessential = shouldRestrictNonessentialApiWork(gate);
    const restrictBulk = shouldRestrictBulkApiImports(gate);
    const essential = input?.essential ?? true;

    if (restrictNonessential && !essential) {
      return {
        allowed: false,
        reason: "storage_restrict_nonessential",
        gate,
        restrictNonessential,
        restrictBulk,
        evaluation: gate,
      };
    }
    if (restrictBulk && !essential) {
      return {
        allowed: false,
        reason: "storage_restrict_bulk",
        gate,
        restrictNonessential,
        restrictBulk,
        evaluation: gate,
      };
    }
    return {
      allowed: true,
      gate,
      restrictNonessential,
      restrictBulk,
      evaluation: gate,
    };
  }

  return {
    getBytes,
    evaluate,
    peekCache: () => cache,
  };
}

export type StorageGuard = ReturnType<typeof createStorageGuard>;
