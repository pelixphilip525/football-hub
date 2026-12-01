import type {
  IngestionBatchCounts,
  IngestionBatchDurationsMs,
  IngestionBatchReport,
  IngestionRecordResult,
} from "./types";

export function emptyCounts(): IngestionBatchCounts {
  return {
    received: 0,
    normalized: 0,
    validated: 0,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    rejected: 0,
    deferred: 0,
    conflicts: 0,
    duplicatesPrevented: 0,
    apiRequests: 0,
    cacheHits: 0,
  };
}

export function createBatchReport(input: {
  batchId: string;
  providerCode: string;
  entityKind: string;
  startedAt?: Date;
}): IngestionBatchReport {
  const started = input.startedAt ?? new Date();
  return {
    batchId: input.batchId,
    providerCode: input.providerCode,
    entityKind: input.entityKind,
    startedAt: started.toISOString(),
    ...emptyCounts(),
    durationMs: { total: 0 },
    estimatedStorageBytes: 0,
    records: [],
  };
}

export function applyRecordResult(
  report: IngestionBatchReport,
  result: IngestionRecordResult,
  opts?: { retainRecords?: boolean },
): void {
  switch (result.persistAction) {
    case "insert":
      report.inserted += 1;
      break;
    case "update":
      report.updated += 1;
      break;
    case "unchanged":
      report.unchanged += 1;
      break;
    case "defer":
      report.deferred += 1;
      break;
    case "reject":
      report.rejected += 1;
      break;
    case "skip":
      report.unchanged += 1;
      break;
  }
  if (
    result.resolutionOutcome === "conflicting_mapping" ||
    result.validationStatus === "conflicting"
  ) {
    report.conflicts += 1;
  }
  if (result.resolutionOutcome === "exact_external_id" && result.persistAction === "unchanged") {
    report.duplicatesPrevented += 1;
  }
  if (opts?.retainRecords) {
    report.records = report.records ?? [];
    report.records.push(result);
  }
}

export function finalizeReport(
  report: IngestionBatchReport,
  durations: IngestionBatchDurationsMs,
  estimatedStorageBytes = 0,
): IngestionBatchReport {
  report.completedAt = new Date().toISOString();
  report.durationMs = durations;
  report.estimatedStorageBytes = estimatedStorageBytes;
  return report;
}

/** Compact summary safe for logs (no credentials / PII dumps). */
export function compactReportSummary(report: IngestionBatchReport): Record<string, unknown> {
  return {
    batchId: report.batchId,
    providerCode: report.providerCode,
    entityKind: report.entityKind,
    inserted: report.inserted,
    updated: report.updated,
    unchanged: report.unchanged,
    rejected: report.rejected,
    deferred: report.deferred,
    conflicts: report.conflicts,
    duplicatesPrevented: report.duplicatesPrevented,
    apiRequests: report.apiRequests,
    cacheHits: report.cacheHits,
    durationMs: report.durationMs.total,
    estimatedStorageBytes: report.estimatedStorageBytes,
  };
}
