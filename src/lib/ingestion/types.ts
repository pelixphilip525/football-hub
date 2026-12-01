/**
 * Phase 5 ingestion pipeline types — normalization, resolution, and batch reporting.
 */

export type ResolutionOutcome =
  | "exact_external_id"
  | "cross_provider"
  | "strong_identity"
  | "new_entity"
  | "ambiguous"
  | "conflicting_mapping"
  | "insufficient";

export type ValidationStatus =
  | "valid"
  | "valid_incomplete"
  | "invalid"
  | "ambiguous"
  | "conflicting"
  | "unsupported";

export type PersistAction =
  | "insert"
  | "update"
  | "unchanged"
  | "skip"
  | "defer"
  | "reject";

export interface IngestionRecordResult {
  entityKind: string;
  providerCode?: string;
  externalId?: string;
  resolutionOutcome: ResolutionOutcome;
  validationStatus: ValidationStatus;
  persistAction: PersistAction;
  canonicalId?: string;
  contentHash?: string;
  messages?: string[];
}

export interface IngestionBatchCounts {
  received: number;
  normalized: number;
  validated: number;
  inserted: number;
  updated: number;
  unchanged: number;
  rejected: number;
  deferred: number;
  conflicts: number;
  duplicatesPrevented: number;
  apiRequests: number;
  cacheHits: number;
}

export interface IngestionBatchDurationsMs {
  retrieve?: number;
  normalize?: number;
  resolve?: number;
  reconcile?: number;
  upsert?: number;
  total: number;
}

export interface IngestionBatchReport extends IngestionBatchCounts {
  batchId: string;
  providerCode: string;
  entityKind: string;
  startedAt: string;
  completedAt?: string;
  durationMs: IngestionBatchDurationsMs;
  estimatedStorageBytes: number;
  records?: IngestionRecordResult[];
}

/** Hints used when resolving a provider match to a canonical match row. */
export interface MatchEvidence {
  providerMatchId?: string;
  competitionExternalId?: string;
  competitionSeasonExternalId?: string;
  seasonLabel?: string;
  kickoffAt?: string;
  homeTeamExternalId?: string;
  awayTeamExternalId?: string;
  homeTeamName?: string;
  awayTeamName?: string;
  roundName?: string;
}

/** Hints used when resolving a provider player to a canonical player row. */
export interface PlayerMatchEvidence {
  providerPlayerId?: string;
  fullName?: string;
  displayName?: string;
  dateOfBirth?: string;
  nationalityIso2?: string;
  currentTeamExternalId?: string;
  shirtNumber?: number | null;
  positionCode?: string;
}

/** Resumable import/sync cursor persisted to sync_checkpoints. */
export type CoverageCheckpoint = {
  competitionId?: string;
  seasonLabel?: string;
  page?: number;
  cursor?: string;
  datasetVersion?: string;
  lastCommittedBatchId?: string;
};