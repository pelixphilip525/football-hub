import type { ProviderCode } from "@/types/canonical";

export interface ShouldWriteProvenanceInput {
  previousHash: string | null | undefined;
  nextHash: string;
  force?: boolean;
}

export function shouldWriteProvenance(input: ShouldWriteProvenanceInput): boolean {
  if (input.force) return true;
  const prev = input.previousHash?.trim() ?? "";
  const next = input.nextHash.trim();
  if (!next) return false;
  return prev !== next;
}

export interface ProvenanceRowDraft {
  canonicalEntityId: string | null;
  recordKind: string;
  recordId: string;
  providerCode: ProviderCode;
  fetchedAt: string | null;
  contentHash: string | null;
  payload: Record<string, unknown> | null;
}

export interface BuildProvenanceRowInput {
  canonicalEntityId?: string | null;
  recordKind: string;
  recordId: string;
  providerCode: ProviderCode;
  fetchedAt?: string | Date | null;
  contentHash?: string | null;
  payload?: Record<string, unknown> | null;
}

function toFetchedAtIso(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

export function buildProvenanceRow(input: BuildProvenanceRowInput): ProvenanceRowDraft {
  return {
    canonicalEntityId: input.canonicalEntityId ?? null,
    recordKind: input.recordKind,
    recordId: input.recordId,
    providerCode: input.providerCode,
    fetchedAt: toFetchedAtIso(input.fetchedAt),
    contentHash: input.contentHash?.trim() ?? null,
    payload: input.payload ?? null,
  };
}

export function buildProvenanceRows(
  inputs: readonly BuildProvenanceRowInput[],
): ProvenanceRowDraft[] {
  return inputs.map(buildProvenanceRow);
}