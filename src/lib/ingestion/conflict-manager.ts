import type { EntityKind, ProviderCode } from "@/types/canonical";
import type { MergeConflict } from "./merge-policy";

export type ConflictKind = "field" | "external_id_remap" | "entity_mapping";

export type ConflictClass =
  | "review_required"
  | "blocking"
  | "informational";

export interface FieldConflictDraft {
  kind: "field";
  entityKind: EntityKind;
  canonicalEntityId: string | null;
  fieldName: string;
  leftProvider: ProviderCode;
  rightProvider: ProviderCode;
  leftValue: unknown;
  rightValue: unknown;
  status: "open";
}

export interface ExternalIdRemapConflictDraft {
  kind: "external_id_remap";
  entityKind: EntityKind;
  canonicalEntityId: string | null;
  providerCode: ProviderCode;
  externalId: string;
  existingCanonicalEntityId: string;
  proposedCanonicalEntityId: string;
  status: "open";
}

export type ConflictDraft = FieldConflictDraft | ExternalIdRemapConflictDraft;

export interface DataConflictInsert {
  entityKind: string;
  canonicalEntityId: string | null;
  fieldName: string | null;
  status: string;
  leftProvider: string | null;
  rightProvider: string | null;
  leftValue: unknown;
  rightValue: unknown;
  resolution: string | null;
  metadata?: Record<string, unknown>;
}

export interface PersistConflictDeps {
  persistConflict: (row: DataConflictInsert) => Promise<string>;
}

export interface MergeProposalFieldSnapshot {
  before: unknown;
  after: unknown;
}

/**
 * Reversible merge metadata only — no destructive DB writes.
 */
export interface MergeProposal {
  entityKind: EntityKind;
  survivingCanonicalId: string;
  sourceCanonicalId: string;
  reason: string;
  fieldSnapshots: Record<string, MergeProposalFieldSnapshot>;
  reversible: true;
  proposedAt: string;
}

export function buildFieldConflict(args: {
  entityKind: EntityKind;
  canonicalEntityId: string | null;
  mergeConflict: MergeConflict;
  leftProvider: ProviderCode;
  rightProvider: ProviderCode;
}): FieldConflictDraft {
  return {
    kind: "field",
    entityKind: args.entityKind,
    canonicalEntityId: args.canonicalEntityId,
    fieldName: args.mergeConflict.field,
    leftProvider: args.leftProvider,
    rightProvider: args.rightProvider,
    leftValue: args.mergeConflict.existing,
    rightValue: args.mergeConflict.incoming,
    status: "open",
  };
}

export function buildExternalIdRemapConflict(args: {
  entityKind: EntityKind;
  providerCode: ProviderCode;
  externalId: string;
  existingCanonicalEntityId: string;
  proposedCanonicalEntityId: string;
}): ExternalIdRemapConflictDraft {
  return {
    kind: "external_id_remap",
    entityKind: args.entityKind,
    canonicalEntityId: args.proposedCanonicalEntityId,
    providerCode: args.providerCode,
    externalId: args.externalId,
    existingCanonicalEntityId: args.existingCanonicalEntityId,
    proposedCanonicalEntityId: args.proposedCanonicalEntityId,
    status: "open",
  };
}

export function classifyConflict(draft: ConflictDraft): ConflictClass {
  if (draft.kind === "external_id_remap") {
    return "blocking";
  }
  return "review_required";
}

export function conflictDraftToInsert(draft: ConflictDraft): DataConflictInsert {
  if (draft.kind === "field") {
    return {
      entityKind: draft.entityKind,
      canonicalEntityId: draft.canonicalEntityId,
      fieldName: draft.fieldName,
      status: draft.status,
      leftProvider: draft.leftProvider,
      rightProvider: draft.rightProvider,
      leftValue: draft.leftValue,
      rightValue: draft.rightValue,
      resolution: null,
    };
  }

  return {
    entityKind: draft.entityKind,
    canonicalEntityId: draft.proposedCanonicalEntityId,
    fieldName: "external_id",
    status: draft.status,
    leftProvider: draft.providerCode,
    rightProvider: draft.providerCode,
    leftValue: {
      canonicalEntityId: draft.existingCanonicalEntityId,
      externalId: draft.externalId,
    },
    rightValue: {
      canonicalEntityId: draft.proposedCanonicalEntityId,
      externalId: draft.externalId,
    },
    resolution: null,
    metadata: { conflictKind: "external_id_remap" },
  };
}

export function prepareMergeProposal(args: {
  entityKind: EntityKind;
  survivingCanonicalId: string;
  sourceCanonicalId: string;
  reason: string;
  merged: Record<string, unknown>;
  previous: Record<string, unknown>;
  changedFields: readonly string[];
  proposedAt?: string;
}): MergeProposal {
  const fieldSnapshots: Record<string, MergeProposalFieldSnapshot> = {};
  for (const field of args.changedFields) {
    fieldSnapshots[field] = {
      before: args.previous[field],
      after: args.merged[field],
    };
  }

  return {
    entityKind: args.entityKind,
    survivingCanonicalId: args.survivingCanonicalId,
    sourceCanonicalId: args.sourceCanonicalId,
    reason: args.reason,
    fieldSnapshots,
    reversible: true,
    proposedAt: args.proposedAt ?? new Date().toISOString(),
  };
}