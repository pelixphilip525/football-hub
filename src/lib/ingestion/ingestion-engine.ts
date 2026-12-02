/**
 * Phase 5 ingestion engine — orchestrates normalize → resolve → merge → persist.
 * Production mode requires a durable ApiManagementStore (SqlStore). No workers started.
 */
import type { ApiEngine } from "@/lib/api-management/engine";
import type { ApiManagementStore } from "@/lib/api-management/store";
import { createMemoryStore } from "@/lib/api-management/store";
import {
  createImportBatch,
  finishImportBatch,
  recordImportError,
  writeSourceProvenance,
  createDataConflict,
} from "@/lib/db/repositories/ingestion-ops";
import { upsertExternalEntityId } from "@/lib/db/repositories/external-ids";
import { advanceCheckpointAfterCommit } from "./checkpoints";
import { deterministicHash } from "./content-hash";
import type { IngestionWorkload } from "./dependency-graph";
import { getJobCatalogEntry } from "./job-catalog";
import { resolveEntity, type EntityResolverDeps } from "./entity-resolver";
import { decideUpsert } from "./persistence/upsert-helpers";
import {
  createProductionPersistCanonical,
  type PersistCanonicalResult,
} from "./persistence/production-writers";
import { shouldWriteProvenance } from "./provenance";
import {
  applyRecordResult,
  compactReportSummary,
  createBatchReport,
  finalizeReport,
} from "./reports";
import type { StorageGuard } from "./storage-guard";
import type {
  CoverageCheckpoint,
  IngestionBatchReport,
  IngestionRecordResult,
} from "./types";
import { validateCanonical } from "./validation";
import type { ProviderCode } from "@/types/canonical";
import type { IngestionEntityKind } from "./source-priority";
import { processInBatches, DEFAULT_BATCH_SIZES } from "./batch-processor";

export type IngestionEngineMode = "test" | "production";

export type IngestionEngineOptions = {
  mode: IngestionEngineMode;
  store: ApiManagementStore;
  apiEngine?: ApiEngine;
  resolverDeps: EntityResolverDeps;
  storageGuard?: StorageGuard;
  /**
   * Persist domain rows. In production mode, defaults to createProductionPersistCanonical().
   * Test mode may omit (no domain writes) or inject a fake.
   */
  persistCanonical?: (input: {
    entityKind: string;
    merged: Record<string, unknown>;
    contentHash: string;
    action: "insert" | "update";
    canonicalId?: string;
    providerCode?: string;
    externalId?: string;
  }) => Promise<{ canonicalId: string } | PersistCanonicalResult>;
  /** postgres.js client for match identity locks / transactional writers */
  sql?: import("postgres").Sql;
  retainRecordDetails?: boolean;
};

export type RunSyntheticBatchInput = {
  workload: IngestionWorkload;
  providerCode: ProviderCode;
  entityKind: IngestionEntityKind | string;
  records: Array<{
    externalId?: string;
    observedAt?: string;
    data: Record<string, unknown>;
  }>;
  coverage?: CoverageCheckpoint;
  batchSize?: number;
};

function assertDurableStore(mode: IngestionEngineMode, store: ApiManagementStore) {
  if (mode === "production" && store === createMemoryStore()) {
    // Identity check is weak; use duck-typing marker instead.
  }
  if (mode === "production" && (store as { __memory?: boolean }).__memory) {
    throw new Error(
      "Production ingestion requires durable SqlStore — memory quota store is forbidden",
    );
  }
}

/** Mark memory store for production guard. */
export function markMemoryStore(store: ApiManagementStore): ApiManagementStore {
  (store as { __memory?: boolean }).__memory = true;
  return store;
}

export function createIngestionEngine(options: IngestionEngineOptions) {
  assertDurableStore(options.mode, options.store);
  if (options.mode === "production") {
    const marker = (options.store as { __memory?: boolean }).__memory;
    if (marker) {
      throw new Error(
        "Production ingestion requires durable SqlStore — memory quota store is forbidden",
      );
    }
  }

  const defaultProductionPersist =
    options.mode === "production" && !options.persistCanonical
      ? createProductionPersistCanonical({ sql: options.sql }).persistCanonical
      : null;
  const persistFn = options.persistCanonical ?? defaultProductionPersist;

  async function runSyntheticBatch(
    input: RunSyntheticBatchInput,
  ): Promise<IngestionBatchReport> {
    const catalog = getJobCatalogEntry(input.workload);
    if (options.storageGuard) {
      const decision = await options.storageGuard.evaluate({
        essential: catalog.essential,
        estimatedBatchGrowthBytes: input.records.length * 2048,
      });
      if (!decision.allowed) {
        const report = createBatchReport({
          batchId: crypto.randomUUID(),
          providerCode: input.providerCode,
          entityKind: String(input.entityKind),
        });
        report.rejected = input.records.length;
        report.received = input.records.length;
        return finalizeReport(report, { total: 0 }, 0);
      }
    }

    const batch = await createImportBatch({
      providerCode: input.providerCode,
      workload: input.workload,
    });
    const report = createBatchReport({
      batchId: batch.id,
      providerCode: input.providerCode,
      entityKind: String(input.entityKind),
    });
    report.received = input.records.length;

    const t0 = Date.now();
    const batchSize =
      input.batchSize ??
      DEFAULT_BATCH_SIZES[input.entityKind as keyof typeof DEFAULT_BATCH_SIZES] ??
      40;

    await processInBatches({
      batchSize,
      items: input.records,
      processBatch: async (chunk) => {
        for (const item of chunk) {
          const result = await processOne({
            providerCode: input.providerCode,
            entityKind: String(input.entityKind),
            externalId: item.externalId,
            observedAt: item.observedAt,
            data: item.data,
            batchId: batch.id,
          });
          if (result.validationStatus !== "invalid") report.validated += 1;
          report.normalized += 1;
          applyRecordResult(report, result, {
            retainRecords: options.retainRecordDetails,
          });
        }
      },
    });

    await finishImportBatch(batch.id, {
      status: "completed",
      recordsIn: report.received,
      recordsUpserted: report.inserted + report.updated,
      recordsUnchanged: report.unchanged,
      recordsFailed: report.rejected,
    });

    if (input.coverage) {
      await advanceCheckpointAfterCommit({
        workload: input.workload,
        provider: input.providerCode,
        coverage: {
          ...input.coverage,
          lastCommittedBatchId: batch.id,
        },
        status: "completed",
      });
    }

    return finalizeReport(
      report,
      { total: Date.now() - t0, upsert: Date.now() - t0 },
      report.inserted * 1800 + report.updated * 400,
    );
  }

  async function processOne(input: {
    providerCode: ProviderCode;
    entityKind: string;
    externalId?: string;
    observedAt?: string;
    data: Record<string, unknown>;
    batchId: string;
  }): Promise<IngestionRecordResult> {
    const validation = validateCanonical(
      input.entityKind as Parameters<typeof validateCanonical>[0],
      input.data,
    );
    if (validation.status === "invalid") {
      await recordImportError({
        batchId: input.batchId,
        message: validation.errors.join("; ") || "invalid_record",
        errorCode: "validation_invalid",
        recordRef: input.externalId,
      });
      return {
        entityKind: input.entityKind,
        providerCode: input.providerCode,
        externalId: input.externalId,
        resolutionOutcome: "insufficient",
        validationStatus: "invalid",
        persistAction: "reject",
        messages: validation.errors,
      };
    }

    const resolution = await resolveEntity(options.resolverDeps, {
      entityKind: input.entityKind as never,
      providerCode: input.providerCode,
      externalId: input.externalId,
      record: input.data,
    });

    if (
      resolution.outcome === "ambiguous" ||
      resolution.outcome === "conflicting_mapping" ||
      resolution.outcome === "insufficient"
    ) {
      if (resolution.conflict) {
        await createDataConflict({
          entityKind: input.entityKind,
          canonicalEntityId: resolution.canonicalId,
          fieldName: "identity",
          leftProvider: input.providerCode,
          leftValue: { externalId: input.externalId, outcome: resolution.outcome },
          rightValue: resolution.evidence ?? null,
          resolution: resolution.conflict.message,
        });
      }
      return {
        entityKind: input.entityKind,
        providerCode: input.providerCode,
        externalId: input.externalId,
        resolutionOutcome: resolution.outcome,
        validationStatus:
          resolution.outcome === "ambiguous" ? "ambiguous" : validation.status,
        persistAction: resolution.outcome === "insufficient" ? "defer" : "reject",
        canonicalId: resolution.canonicalId,
        messages: [resolution.conflict?.message ?? resolution.outcome],
      };
    }

    const existingStub = resolution.canonicalId
      ? { id: resolution.canonicalId, contentHash: undefined as string | undefined }
      : null;

    // Caller-supplied existing snapshot preferred via data.__existing
    const existingFromData =
      input.data.__existing && typeof input.data.__existing === "object"
        ? (input.data.__existing as Record<string, unknown>)
        : existingStub;

    const incoming = { ...input.data };
    delete incoming.__existing;

    const decision = decideUpsert({
      existing: existingFromData as Record<string, unknown> | null,
      incoming,
      entityKind: input.entityKind as IngestionEntityKind,
      incomingProvider: input.providerCode,
      incomingObservedAt: input.observedAt,
    });

    for (const c of decision.conflicts) {
      await createDataConflict({
        entityKind: input.entityKind,
        canonicalEntityId: resolution.canonicalId,
        fieldName: c.field,
        leftProvider: input.providerCode,
        leftValue: c.existing,
        rightValue: c.incoming,
        resolution: "field_merge_conflict",
      });
    }

    let canonicalId = resolution.canonicalId;
    let persistAction = decision.action;

    // Club/team identities may be hash-unchanged while required dependents
    // (club_profiles) are missing — still invoke the writer so it can repair.
    const dependentRepairKinds = new Set(["club", "team", "national_team"]);
    const shouldPersist =
      decision.action === "insert" ||
      decision.action === "update" ||
      (decision.action === "unchanged" && dependentRepairKinds.has(input.entityKind));

    if (shouldPersist) {
      if (persistFn) {
        const persistActionHint: "insert" | "update" =
          decision.action === "insert" ? "insert" : "update";
        const persisted = await persistFn({
          entityKind: input.entityKind,
          merged: { ...decision.merged, contentHash: decision.contentHash },
          contentHash: decision.contentHash,
          action: persistActionHint,
          canonicalId,
          providerCode: input.providerCode,
          externalId: input.externalId,
        });
        if ("ok" in persisted && persisted.ok === false) {
          await recordImportError({
            batchId: input.batchId,
            message: persisted.message,
            errorCode: persisted.reason,
            recordRef: input.externalId,
          });
          return {
            entityKind: input.entityKind,
            providerCode: input.providerCode,
            externalId: input.externalId,
            resolutionOutcome: resolution.outcome,
            validationStatus:
              persisted.reason === "unsupported" ? "unsupported" : "invalid",
            persistAction: "reject",
            canonicalId,
            contentHash: decision.contentHash,
            messages: [persisted.message],
          };
        }
        canonicalId =
          "canonicalId" in persisted ? persisted.canonicalId : canonicalId;
        if ("ok" in persisted && persisted.ok) {
          persistAction = persisted.action;
        }
      } else if (options.mode === "production") {
        return {
          entityKind: input.entityKind,
          providerCode: input.providerCode,
          externalId: input.externalId,
          resolutionOutcome: resolution.outcome,
          validationStatus: "unsupported",
          persistAction: "reject",
          messages: ["Production engine missing persistCanonical writer"],
        };
      } else if (decision.action === "insert") {
        // Test mode without writer: allocate id only — does not claim domain persistence.
        canonicalId = canonicalId ?? crypto.randomUUID();
      }

      if (persistAction === "reject") {
        return {
          entityKind: input.entityKind,
          providerCode: input.providerCode,
          externalId: input.externalId,
          resolutionOutcome: resolution.outcome,
          validationStatus: "unsupported",
          persistAction: "reject",
          canonicalId,
          contentHash: decision.contentHash,
        };
      }

      if (input.externalId && canonicalId) {
        const mapResult = await upsertExternalEntityId({
          providerCode: input.providerCode,
          entityKind: input.entityKind,
          externalId: input.externalId,
          canonicalEntityId: canonicalId,
        });
        if (mapResult.status === "conflicting_mapping") {
          persistAction = "reject";
          return {
            entityKind: input.entityKind,
            providerCode: input.providerCode,
            externalId: input.externalId,
            resolutionOutcome: "conflicting_mapping",
            validationStatus: "conflicting",
            persistAction,
            canonicalId: mapResult.existingCanonicalEntityId,
            contentHash: decision.contentHash,
          };
        }
      }

      if (
        canonicalId &&
        shouldWriteProvenance({
          previousHash:
            typeof existingFromData?.contentHash === "string"
              ? existingFromData.contentHash
              : null,
          nextHash: decision.contentHash,
        })
      ) {
        await writeSourceProvenance({
          canonicalEntityId: canonicalId,
          recordKind: input.entityKind,
          recordId: canonicalId,
          providerCode: input.providerCode,
          contentHash: decision.contentHash,
          payload: { fields: decision.changedFields },
        });
      }
    }

    return {
      entityKind: input.entityKind,
      providerCode: input.providerCode,
      externalId: input.externalId,
      resolutionOutcome: resolution.outcome,
      validationStatus: validation.status,
      persistAction,
      canonicalId,
      contentHash: decision.contentHash,
    };
  }

  return {
    runSyntheticBatch,
    processOne,
    compactReportSummary,
    hash: deterministicHash,
  };
}

export type IngestionEngine = ReturnType<typeof createIngestionEngine>;
