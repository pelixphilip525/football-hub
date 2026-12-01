export type {
  AuthMethod,
  CapabilityEntry,
  CapabilityStatus,
  CircuitState,
  Clock,
  CredentialHealth,
  CredentialRecord,
  EngineRequest,
  EngineResult,
  ErrorClass,
  ProviderCapability,
  ProviderKind,
  ProviderRuntimeConfig,
  ProviderSourceMeta,
  QuotaGroup,
  QuotaReservation,
  RequestPriority,
} from "./types";

export {
  discoverCredentialEnvSlots,
  listConfiguredCredentialSlots,
  listCredentialEnvProviders,
  registerCredentialEnvProvider,
  resetCredentialEnvProvidersForTests,
  toCredentialRefDrafts,
  type CredentialDiscoveryReport,
  type CredentialDuplicateGroup,
  type CredentialEnvMap,
  type CredentialEnvProviderConfig,
  type DiscoveredCredentialSlot,
} from "./credential-env";

export { assertCredentialSchemaSupportsDynamicKeys } from "./schema-support";

export {
  listProviders,
  getProvider,
  requireProvider,
  isHostAllowed,
  authenticatedProviderCodes,
} from "./provider-registry";

export {
  listCapabilities,
  getCapability,
  isCapabilityUsable,
  providersForCapability,
} from "./provider-capabilities";

export {
  syncCredentialsFromEnv,
  activateCredential,
  deactivateCredential,
  resolveSecretFromEnv,
} from "./credential-registry";

export {
  selectCredential,
  putCredentialCooldown,
  type SelectionResult,
} from "./credential-selector";

export {
  usageDateKey,
  minuteWindowStartMs,
  remainingDaily,
  remainingMinute,
  applySafetyReserve,
} from "./quota-manager";

export {
  reserveQuota,
  confirmReservation,
  reconcileFromHeaders,
} from "./quota-reservation";

export { checkMinuteRateLimit, retryAfterFromRateLimit } from "./rate-limiter";

export {
  buildRequestIdentity,
  buildCacheKey,
  canonicalizeParams,
} from "./request-identity";

export {
  executeHttp,
  validateWithSchema,
  type HttpTransport,
} from "./request-executor";

export {
  createLocalSingleFlight,
  tryDistributedDedupeLock,
} from "./request-deduplication";

export {
  DEFAULT_RETRY_POLICY,
  shouldRetry,
  computeBackoffMs,
  waitForRetry,
} from "./retry-policy";

export {
  DEFAULT_BREAKER,
  allowRequest,
  getCircuitState,
  recordOutcome,
  resetCircuitBreakersForTests,
  tryAcquireRecoveryProbe,
} from "./circuit-breaker";

export {
  createMemoryResponseCache,
  type ResponseCache,
  type CacheStats,
} from "./cache";

export { createUsageTracker, type UsageTracker } from "./usage-tracker";

export {
  priorityRank,
  comparePriority,
  allowsSafetyReserveBypass,
  nextFairIndex,
} from "./priority-scheduler";

export {
  createOrUpdateJob,
  claimNextJob,
  completeJob,
  failJob,
} from "./job-repository";

export {
  listFallbackProviders,
  canFallbackTo,
} from "./provider-fallback";

export {
  ApiManagementError,
  sanitizeErrorMessage,
  classifyHttpStatus,
  parseRetryAfterMs,
} from "./errors";

export { systemClock, createFakeClock } from "./clock";

export { createMemoryStore, type ApiManagementStore } from "./store";
export { createSqlStore, type SqlClient } from "./sql-store";

export { createApiEngine, type ApiEngine, type CreateApiEngineOptions } from "./engine";

export {
  evaluateApiStorageGate,
  shouldRestrictNonessentialApiWork,
  shouldRestrictBulkApiImports,
} from "./storage-gate";
