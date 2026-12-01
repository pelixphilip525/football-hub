import type { ProviderCode } from "@/types/canonical";
import { deterministicHash } from "../content-hash";
import { mergeRecords } from "../merge-policy";
import type { IngestionEntityKind } from "../source-priority";
import type { PersistAction } from "../types";

export type UpsertDecision = {
  action: PersistAction;
  merged: Record<string, unknown>;
  contentHash: string;
  changedFields: string[];
  conflicts: Array<{ field: string; existing: unknown; incoming: unknown }>;
};

/**
 * Compare incoming canonical content to existing row; skip unchanged writes.
 */
export function decideUpsert(input: {
  existing: Record<string, unknown> | null;
  incoming: Record<string, unknown>;
  entityKind: IngestionEntityKind;
  incomingProvider: ProviderCode;
  existingProvider?: ProviderCode;
  incomingObservedAt?: string | null;
  existingObservedAt?: string | null;
  excludeHashKeys?: string[];
}): UpsertDecision {
  const excludeKeys = new Set(
    input.excludeHashKeys ?? ["observedAt", "fetchedAt", "ingestedAt"],
  );
  const contentHash = deterministicHash(input.incoming, { excludeKeys });

  if (!input.existing) {
    return {
      action: "insert",
      merged: input.incoming,
      contentHash,
      changedFields: Object.keys(input.incoming),
      conflicts: [],
    };
  }

  const existingExclude = new Set([
    ...excludeKeys,
    "id",
    "createdAt",
    "updatedAt",
    "contentHash",
  ]);
  const existingHash =
    typeof input.existing.contentHash === "string"
      ? input.existing.contentHash
      : deterministicHash(input.existing, { excludeKeys: existingExclude });

  if (existingHash === contentHash) {
    return {
      action: "unchanged",
      merged: input.existing,
      contentHash,
      changedFields: [],
      conflicts: [],
    };
  }

  const mergedResult = mergeRecords(input.existing, input.incoming, {
    entityKind: input.entityKind,
    incomingProvider: input.incomingProvider,
    existingProvider: input.existingProvider,
    incomingObservedAt: input.incomingObservedAt ?? undefined,
    existingObservedAt: input.existingObservedAt ?? undefined,
  });

  return {
    action: mergedResult.changedFields.length > 0 ? "update" : "unchanged",
    merged: mergedResult.merged,
    contentHash,
    changedFields: mergedResult.changedFields,
    conflicts: mergedResult.conflicts.map((c) => ({
      field: c.field,
      existing: c.existing,
      incoming: c.incoming,
    })),
  };
}
