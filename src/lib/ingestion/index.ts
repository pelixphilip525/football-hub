export {
  ENTITY_MATCH_RULES,
  INGESTION_STAGES,
  TARGET_REFRESH_INTERVALS,
  type IngestionStage,
  type SyncWorkload,
} from "./pipeline";

export {
  deterministicHash,
  type DeterministicHashOptions,
} from "./content-hash";

export {
  DEFAULT_SOURCE_PRIORITY,
  compareProviderPriority,
  getFieldSourcePriority,
  pickPreferredProvider,
  type IngestionEntityKind,
  type SourcePriorityTable,
} from "./source-priority";

export type {
  CoverageCheckpoint,
  IngestionBatchCounts,
  IngestionBatchDurationsMs,
  IngestionBatchReport,
  IngestionRecordResult,
  MatchEvidence,
  PersistAction,
  PlayerMatchEvidence,
  ResolutionOutcome,
  ValidationStatus,
} from "./types";

export {
  mergeField,
  mergeRecords,
  providerPriorityRank,
  type FieldMergeAction,
  type FieldMergeContext,
  type MergeConflict,
  type MergeFieldResult,
  type MergeRecordsOptions,
  type MergeRecordsResult,
} from "./merge-policy";

export {
  DEFAULT_MATCH_KICKOFF_WINDOW_MINUTES,
  buildMatchEvidenceFromRecord,
  scoreClubCandidate,
  scoreMatchCandidate,
  scorePlayerCandidate,
  type ClubCandidateRecord,
  type MatchCandidateRecord,
  type MatchScoreInput,
  type PlayerCandidateRecord,
} from "./candidate-matcher";

export {
  AMBIGUITY_MARGIN,
  STRONG_CANDIDATE_SCORE,
  resolveEntity,
  type EntityCandidate,
  type EntityResolverDeps,
  type ExternalIdLink,
  type ResolveEntityInput,
  type ResolutionConflict,
  type ResolutionResult,
} from "./entity-resolver";

export {
  DB_MATCH_STATUSES,
  mapMatchStatusToDb,
  validateCanonical,
  type DbMatchStatus,
  type ValidationResult,
} from "./validation";

export {
  buildProvenanceRow,
  buildProvenanceRows,
  shouldWriteProvenance,
  type BuildProvenanceRowInput,
  type ProvenanceRowDraft,
  type ShouldWriteProvenanceInput,
} from "./provenance";

export {
  buildExternalIdRemapConflict,
  buildFieldConflict,
  classifyConflict,
  conflictDraftToInsert,
  prepareMergeProposal,
  type ConflictClass,
  type ConflictDraft,
  type ConflictKind,
  type DataConflictInsert,
  type ExternalIdRemapConflictDraft,
  type FieldConflictDraft,
  type MergeProposal,
  type MergeProposalFieldSnapshot,
  type PersistConflictDeps,
} from "./conflict-manager";

export {
  INGESTION_DEPENDENCY_ORDER,
  canRunWorkload,
  prerequisitesFor,
  topologicalLayers,
  type IngestionWorkload,
} from "./dependency-graph";

export {
  buildJobCatalog,
  getJobCatalogEntry,
  makeJobKey,
  type JobCatalogEntry,
} from "./job-catalog";

export {
  advanceCheckpointAfterCommit,
  jobOrchestrationCheckpoint,
  loadCheckpoint,
  mergeCoverage,
} from "./checkpoints";

export {
  createStorageGuard,
  type IngestionStorageDecision,
  type StorageGuard,
  type StorageGuardOptions,
} from "./storage-guard";

export {
  DEFAULT_BATCH_SIZES,
  chunkArray,
  processInBatches,
} from "./batch-processor";

export {
  applyRecordResult,
  compactReportSummary,
  createBatchReport,
  emptyCounts,
  finalizeReport,
} from "./reports";

export {
  createIngestionEngine,
  markMemoryStore,
  type IngestionEngine,
  type IngestionEngineOptions,
  type RunSyntheticBatchInput,
} from "./ingestion-engine";

export { decideUpsert, type UpsertDecision } from "./persistence/upsert-helpers";

export {
  createProductionPersistCanonical,
  INITIAL_IMPORT_SUPPORTED_KINDS,
  SUPPORTED_ENTITY_KINDS,
  type PersistCanonicalInput,
  type PersistCanonicalResult,
} from "./persistence/production-writers";

export {
  buildCompetitionIdentity,
  choosePresentationSlug,
  COMPETITION_IDENTITY_EXAMPLES,
  isCrossCountryPresentationCollision,
  type CompetitionIdentityInput,
  type CompetitionIdentityParts,
} from "./competition-identity";

export {
  batchInsertPlayers,
  type PlayerBatchRow,
  type PlayerBatchResult,
} from "./persistence/batch-player-insert";

export {
  bulkPersistPlayers,
  type BulkPlayerInput,
  type BulkPlayerPersistResult,
} from "./persistence/bulk-player-persist";

export {
  bulkPersistMatches,
  type BulkMatchInput,
  type BulkMatchPersistResult,
} from "./persistence/bulk-match-persist";

export {
  PLAYER_COACH_CAPABILITY_MATRIX,
  capabilityFor,
  type CapabilityRow,
  type CapabilityStatus,
} from "./provider-capabilities";

export {
  buildMediaMetadataDraft,
  deterministicMediaObjectKey,
  type MediaMetadataDraft,
} from "./media-metadata";

export {
  buildMatchIdentityLockKey,
  withMatchIdentityLock,
} from "./persistence/match-identity";

export { runImportPreflight, type ImportPreflightResult } from "./import-preflight";
export {
  buildPhase6InitialImportPlan,
  PHASE61_REPRESENTATIVE_FIXTURES,
  type ImportPlan,
} from "./import-planner";

export {
  BACKUP_RESTORE_REQUIREMENTS,
  DEFAULT_BACKUP_RETENTION_DAYS,
  buildBackupObjectKey,
  estimateBackupStorageCostUsd,
  type ArchiveManifest,
  type BackupManifest,
} from "./backup";

export { checkPgTools, requirePgTools, type PgToolsReport } from "./pg-tools";
export {
  prepareDatabaseBackup,
  buildIsolatedRestorePlan,
  cleanupBackupTemp,
  buildPgDumpArgs,
  buildPgRestoreArgs,
} from "./backup-ops";

export {
  assertRestoreTargetGate,
  withDatabaseName,
  type RestoreTargetGateResult,
} from "./restore-target";

export {
  buildMediaObjectKey,
  hashMediaIdentity,
  validateMediaLicense,
  validateMediaMetadata,
} from "./media";

export * from "./contracts";
export * from "./normalizers";
