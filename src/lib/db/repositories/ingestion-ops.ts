import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  dataConflicts,
  entityAliases,
  entityMerges,
  importBatches,
  importErrors,
  sourceProvenance,
  syncCheckpoints,
} from "@/lib/db/schema";
import { uuidSchema } from "@/lib/db/validation/common";
import type { CoverageCheckpoint } from "@/lib/ingestion/types";

export async function getSyncCheckpoint(workload: string, provider: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(syncCheckpoints)
    .where(and(eq(syncCheckpoints.workload, workload), eq(syncCheckpoints.provider, provider)))
    .limit(1);
  return rows[0] ?? null;
}

export async function upsertSyncCheckpoint(input: {
  workload: string;
  provider: string;
  cursor?: string | null;
  status?: string;
  coverage?: CoverageCheckpoint | Record<string, unknown> | null;
  lastSuccessAt?: Date | null;
}) {
  const existing = await getSyncCheckpoint(input.workload, input.provider);
  const db = getDb();
  if (existing) {
    const updated = await db
      .update(syncCheckpoints)
      .set({
        cursor: input.cursor === undefined ? existing.cursor : input.cursor,
        status: input.status ?? existing.status,
        coverageJson:
          input.coverage === undefined
            ? existing.coverageJson
            : (input.coverage as Record<string, unknown>),
        lastSuccessAt:
          input.lastSuccessAt === undefined ? existing.lastSuccessAt : input.lastSuccessAt,
        updatedAt: new Date(),
      })
      .where(eq(syncCheckpoints.id, existing.id))
      .returning();
    return updated[0]!;
  }
  const inserted = await db
    .insert(syncCheckpoints)
    .values({
      workload: input.workload,
      provider: input.provider,
      cursor: input.cursor ?? null,
      status: input.status ?? "idle",
      coverageJson: (input.coverage as Record<string, unknown> | null) ?? null,
      lastSuccessAt: input.lastSuccessAt ?? null,
    })
    .returning();
  return inserted[0]!;
}

export async function createImportBatch(input: {
  providerCode: string;
  workload: string;
  status?: string;
}) {
  const db = getDb();
  const rows = await db
    .insert(importBatches)
    .values({
      providerCode: input.providerCode,
      workload: input.workload,
      status: input.status ?? "running",
      startedAt: new Date(),
    })
    .returning();
  return rows[0]!;
}

export async function finishImportBatch(
  batchId: string,
  counts: {
    status: string;
    recordsIn?: number;
    recordsUpserted?: number;
    recordsUnchanged?: number;
    recordsFailed?: number;
  },
) {
  const db = getDb();
  const rows = await db
    .update(importBatches)
    .set({
      status: counts.status,
      finishedAt: new Date(),
      recordsIn: counts.recordsIn ?? 0,
      recordsUpserted: counts.recordsUpserted ?? 0,
      recordsUnchanged: counts.recordsUnchanged ?? 0,
      recordsFailed: counts.recordsFailed ?? 0,
    })
    .where(eq(importBatches.id, uuidSchema.parse(batchId)))
    .returning();
  return rows[0]!;
}

export async function recordImportError(input: {
  batchId: string;
  message: string;
  errorCode?: string;
  recordRef?: string;
  payload?: Record<string, unknown>;
}) {
  const db = getDb();
  const rows = await db
    .insert(importErrors)
    .values({
      batchId: uuidSchema.parse(input.batchId),
      message: input.message,
      errorCode: input.errorCode,
      recordRef: input.recordRef,
      payload: input.payload,
    })
    .returning();
  return rows[0]!;
}

export async function writeSourceProvenance(input: {
  canonicalEntityId?: string | null;
  recordKind: string;
  recordId: string;
  providerCode: string;
  fetchedAt?: Date | null;
  contentHash?: string | null;
  payload?: Record<string, unknown> | null;
}) {
  const rows = await writeSourceProvenanceBatch([input]);
  return rows[0]!;
}

/** Multi-row provenance insert — one round trip for a bounded batch. */
export async function writeSourceProvenanceBatch(
  inputs: Array<{
    canonicalEntityId?: string | null;
    recordKind: string;
    recordId: string;
    providerCode: string;
    fetchedAt?: Date | null;
    contentHash?: string | null;
    payload?: Record<string, unknown> | null;
  }>,
) {
  if (inputs.length === 0) return [] as (typeof sourceProvenance.$inferSelect)[];
  const db = getDb();
  const values = inputs.map((input) => ({
    canonicalEntityId: input.canonicalEntityId
      ? uuidSchema.parse(input.canonicalEntityId)
      : null,
    recordKind: input.recordKind,
    recordId: input.recordId,
    providerCode: input.providerCode,
    fetchedAt: input.fetchedAt ?? new Date(),
    contentHash: input.contentHash ?? null,
    payload: input.payload ?? null,
  }));
  return db.insert(sourceProvenance).values(values).returning();
}

export async function createDataConflict(input: {
  entityKind: string;
  canonicalEntityId?: string | null;
  fieldName?: string | null;
  leftProvider?: string | null;
  rightProvider?: string | null;
  leftValue?: unknown;
  rightValue?: unknown;
  resolution?: string | null;
  status?: string;
}) {
  const db = getDb();
  const rows = await db
    .insert(dataConflicts)
    .values({
      entityKind: input.entityKind,
      canonicalEntityId: input.canonicalEntityId
        ? uuidSchema.parse(input.canonicalEntityId)
        : null,
      fieldName: input.fieldName ?? null,
      status: input.status ?? "open",
      leftProvider: input.leftProvider ?? null,
      rightProvider: input.rightProvider ?? null,
      leftValue: input.leftValue as never,
      rightValue: input.rightValue as never,
      resolution: input.resolution ?? null,
    })
    .returning();
  return rows[0]!;
}

export async function upsertEntityAlias(input: {
  canonicalEntityId: string;
  alias: string;
  aliasNormalized: string;
  languageCode?: string | null;
  source?: string | null;
}) {
  const db = getDb();
  const existing = await db
    .select()
    .from(entityAliases)
    .where(
      and(
        eq(entityAliases.canonicalEntityId, uuidSchema.parse(input.canonicalEntityId)),
        eq(entityAliases.aliasNormalized, input.aliasNormalized),
      ),
    )
    .limit(1);
  if (existing[0]) return existing[0];
  const rows = await db
    .insert(entityAliases)
    .values({
      canonicalEntityId: uuidSchema.parse(input.canonicalEntityId),
      alias: input.alias,
      aliasNormalized: input.aliasNormalized,
      languageCode: input.languageCode ?? null,
      source: input.source ?? null,
    })
    .returning();
  return rows[0]!;
}

export async function findAliasesByNormalized(aliasNormalized: string, limit = 20) {
  const db = getDb();
  return db
    .select()
    .from(entityAliases)
    .where(eq(entityAliases.aliasNormalized, aliasNormalized))
    .limit(limit);
}

export async function prepareEntityMerge(input: {
  entityKind: string;
  survivingEntityId: string;
  mergedEntityId: string;
  reason?: string;
}) {
  const db = getDb();
  const rows = await db
    .insert(entityMerges)
    .values({
      entityKind: input.entityKind,
      survivingEntityId: uuidSchema.parse(input.survivingEntityId),
      mergedEntityId: uuidSchema.parse(input.mergedEntityId),
      reason: input.reason ?? "pending_approval",
      isReversed: false,
    })
    .returning();
  return rows[0]!;
}
