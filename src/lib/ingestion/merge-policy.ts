import type { ProviderCode } from "@/types/canonical";
import {
  compareProviderPriority,
  getFieldSourcePriority,
  type IngestionEntityKind,
  type SourcePriorityTable,
  DEFAULT_SOURCE_PRIORITY,
} from "./source-priority";

export type FieldMergeAction = "keep_existing" | "take_incoming" | "conflict" | "fill_null";

export interface FieldMergeContext {
  field: string;
  entityKind: IngestionEntityKind;
  incoming: unknown;
  existing: unknown;
  incomingProvider: ProviderCode;
  existingProvider?: ProviderCode;
  incomingObservedAt?: string;
  existingObservedAt?: string;
  sourcePriorityRankIncoming: number;
  sourcePriorityRankExisting: number;
  verifiedCorrection?: boolean;
}

export interface MergeFieldResult {
  value: unknown;
  action: FieldMergeAction;
}

export interface MergeConflict {
  field: string;
  existing: unknown;
  incoming: unknown;
  reason: string;
}

export interface MergeRecordsOptions {
  entityKind: IngestionEntityKind;
  incomingProvider: ProviderCode;
  existingProvider?: ProviderCode;
  incomingObservedAt?: string;
  existingObservedAt?: string;
  verifiedCorrection?: boolean;
  skipFields?: ReadonlySet<string>;
  priorityTable?: SourcePriorityTable;
}

export interface MergeRecordsResult<T extends Record<string, unknown>> {
  merged: T;
  changedFields: string[];
  conflicts: MergeConflict[];
}

const SCORE_FIELD_RE =
  /^(home|away)Score(Ft|Ht|Et|Pen)$|^points$|^goals(For|Against)?$|^score$/i;

function isNullish(value: unknown): boolean {
  return value === null || value === undefined;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (isNullish(a) && isNullish(b)) return true;
  if (typeof a === "object" && typeof b === "object" && a !== null && b !== null) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

function parseObservedAt(iso: string | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

function isScoreField(field: string): boolean {
  return SCORE_FIELD_RE.test(field);
}

function isScoreDecrease(existing: unknown, incoming: unknown): boolean {
  if (typeof existing !== "number" || typeof incoming !== "number") return false;
  if (!Number.isInteger(existing) || !Number.isInteger(incoming)) return false;
  return incoming < existing;
}

export function providerPriorityRank(
  entityKind: IngestionEntityKind,
  field: string,
  provider: ProviderCode,
  table: SourcePriorityTable = DEFAULT_SOURCE_PRIORITY,
): number {
  const order = getFieldSourcePriority(entityKind, field, table);
  const idx = order.indexOf(provider);
  return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
}

export function mergeField(ctx: FieldMergeContext): MergeFieldResult {
  const { field, incoming, existing } = ctx;

  if (isNullish(incoming) && !isNullish(existing)) {
    return { value: existing, action: "keep_existing" };
  }

  if (isNullish(existing) && !isNullish(incoming)) {
    return { value: incoming, action: "fill_null" };
  }

  if (isNullish(existing) && isNullish(incoming)) {
    return { value: existing ?? incoming ?? null, action: "keep_existing" };
  }

  const inAt = parseObservedAt(ctx.incomingObservedAt);
  const exAt = parseObservedAt(ctx.existingObservedAt);
  const incomingIsStale =
    inAt !== null && exAt !== null && inAt < exAt && !ctx.verifiedCorrection;

  if (incomingIsStale) {
    return { value: existing, action: "keep_existing" };
  }

  if (valuesEqual(existing, incoming)) {
    return { value: existing, action: "keep_existing" };
  }

  const incomingIsNewer = inAt !== null && exAt !== null && inAt > exAt;

  if (ctx.verifiedCorrection) {
    return { value: incoming, action: "take_incoming" };
  }

  if (isScoreField(field) && isScoreDecrease(existing, incoming) && incomingIsNewer) {
    return { value: incoming, action: "take_incoming" };
  }

  if (incomingIsNewer) {
    return { value: incoming, action: "take_incoming" };
  }

  const timesEqualOrUnknown =
    inAt === null || exAt === null || inAt === exAt;

  if (timesEqualOrUnknown && ctx.existingProvider) {
    const priorityCmp = compareProviderPriority(
      ctx.entityKind,
      field,
      ctx.incomingProvider,
      ctx.existingProvider,
    );
    if (priorityCmp < 0) {
      return { value: incoming, action: "take_incoming" };
    }
    if (priorityCmp > 0) {
      return { value: existing, action: "keep_existing" };
    }
  }

  if (timesEqualOrUnknown) {
    const rankIn = ctx.sourcePriorityRankIncoming;
    const rankEx = ctx.sourcePriorityRankExisting;
    if (rankIn < rankEx) {
      return { value: incoming, action: "take_incoming" };
    }
    if (rankEx < rankIn) {
      return { value: existing, action: "keep_existing" };
    }
  }

  return { value: existing, action: "conflict" };
}

export function mergeRecords<T extends Record<string, unknown>>(
  existing: T,
  incoming: Partial<T>,
  opts: MergeRecordsOptions,
): MergeRecordsResult<T> {
  const table = opts.priorityTable ?? DEFAULT_SOURCE_PRIORITY;
  const skip = opts.skipFields ?? new Set<string>(["id", "entityId"]);
  const merged = { ...existing };
  const changedFields: string[] = [];
  const conflicts: MergeConflict[] = [];

  const keys = new Set([...Object.keys(existing), ...Object.keys(incoming)]);

  for (const field of keys) {
    if (skip.has(field)) continue;

    const existingVal = existing[field];
    const incomingVal = incoming[field];
    if (incomingVal === undefined) continue;

    const existingProvider = opts.existingProvider;
    const rankIncoming = providerPriorityRank(opts.entityKind, field, opts.incomingProvider, table);
    const rankExisting = existingProvider
      ? providerPriorityRank(opts.entityKind, field, existingProvider, table)
      : Number.MAX_SAFE_INTEGER;

    const result = mergeField({
      field,
      entityKind: opts.entityKind,
      incoming: incomingVal,
      existing: existingVal,
      incomingProvider: opts.incomingProvider,
      existingProvider,
      incomingObservedAt: opts.incomingObservedAt,
      existingObservedAt: opts.existingObservedAt,
      sourcePriorityRankIncoming: rankIncoming,
      sourcePriorityRankExisting: rankExisting,
      verifiedCorrection: opts.verifiedCorrection,
    });

    if (result.action === "conflict") {
      conflicts.push({
        field,
        existing: existingVal,
        incoming: incomingVal,
        reason: "Values differ with equal source priority and no clear temporal winner",
      });
      continue;
    }

    if (!valuesEqual(merged[field], result.value)) {
      (merged as Record<string, unknown>)[field] = result.value;
      if (result.action === "take_incoming" || result.action === "fill_null") {
        changedFields.push(field);
      }
    }
  }

  return { merged, changedFields, conflicts };
}