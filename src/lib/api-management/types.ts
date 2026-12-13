/**
 * Multi-credential API management contracts (Phase 4 engine).
 */

import type { ProviderCode } from "@/types/canonical";

export type CredentialHealth =
  | "healthy"
  | "degraded"
  | "exhausted"
  | "disabled"
  | "unknown";

/** Priority classes — lower numeric rank = higher urgency. */
export type RequestPriority =
  | "critical_live"
  | "live_events"
  | "active_match"
  | "upcoming_fixtures"
  | "lineups"
  | "final_verification"
  | "standings"
  | "metadata"
  | "historical_backfill"
  | "optional_enrichment"
  /** Legacy aliases mapped in priority-scheduler */
  | "live"
  | "near_live"
  | "standard"
  | "backfill"
  | "manual";

export type ProviderKind =
  | "authenticated_rest"
  | "public_rest"
  | "sparql"
  | "static_dataset"
  | "other";

export type CapabilityStatus =
  | "supported"
  | "unsupported"
  | "restricted"
  | "unknown"
  | "temporarily_unavailable";

export type ProviderCapability =
  | "competition_discovery"
  | "historical_fixtures"
  | "live_scores"
  | "match_events"
  | "lineups"
  | "team_statistics"
  | "player_statistics"
  | "standings"
  | "player_biographies"
  | "coach_biographies"
  | "transfers"
  | "stadium_metadata"
  | "historical_awards"
  | "media_metadata"
  | "provider_status"
  | "countries"
  | "teams"
  | "venues"
  | "players"
  | "coaches"
  | "squads"
  | "top_scorers"
  | "top_assists"
  | "trophies"
  | "person_info"
  | "sparql_query"
  | "static_manifest";

export type AuthMethod = "api_key_header" | "api_key_query" | "none" | "bearer";

export type CircuitState = "closed" | "open" | "half_open";

export type ErrorClass =
  | "validation"
  | "auth"
  | "not_found"
  | "rate_limited"
  | "quota_exhausted"
  | "unavailable"
  | "timeout"
  | "network"
  | "provider_error"
  | "ssrf_blocked"
  | "response_too_large"
  | "circuit_open"
  | "unsupported"
  | "internal";

export interface QuotaGroup {
  id: string;
  provider: ProviderCode | string;
  /**
   * When true, credentials in this group share one account allowance.
   * Only combine independently authorized quotas where provider terms permit.
   */
  sharedAllowance: boolean;
  dailyLimit?: number | null;
  minuteLimit?: number | null;
  resetTimezone?: string | null;
  /** Optional account-level label (e.g. "shared-default", "account-a"). */
  name?: string;
}

export interface CredentialRecord {
  id: string;
  provider: string;
  /** Env var name holding the secret — never the secret itself. */
  secretEnvVar: string;
  quotaGroupId: string;
  health: CredentialHealth;
  /** Activation flag — deactivated credentials stay referenced but unused. */
  isEnabled: boolean;
  priorityWeight: number;
  label?: string | null;
  /** Persisted provider cooldown. A future instant means the credential stays ineligible. */
  cooldownUntil?: string | null;
}

export interface QuotaReservation {
  credentialId: string | null;
  quotaGroupId: string;
  units: number;
  reservedAt: string;
  requestKey: string;
  status: "reserved" | "confirmed" | "rejected" | "uncertain";
}

export interface ProviderRuntimeConfig {
  code: ProviderCode | string;
  displayName: string;
  kind: ProviderKind;
  baseUrl: string;
  allowedHosts: string[];
  authMethod: AuthMethod;
  /** Header or query param name when authMethod uses a key. */
  authParamName?: string;
  requiresCredential: boolean;
  enabled: boolean;
  defaultTimeoutMs: number;
  maxRetries: number;
  /** Conservative defaults — documented as unverified unless noted. */
  quotaNotes: string;
  defaultDailyLimit: number | null;
  defaultMinuteLimit: number | null;
  resetTimezone: string | null;
  licensingNotes: string[];
  userAgent?: string;
}

export interface CapabilityEntry {
  capability: ProviderCapability;
  status: CapabilityStatus;
  notes?: string;
}

export interface EngineRequest {
  provider: string;
  operation: string;
  capability: ProviderCapability;
  method?: "GET" | "POST";
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  priority?: RequestPriority;
  /** Idempotent reservation / dedupe key component. */
  requestKey?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
  skipCache?: boolean;
  /** When true, use mock transport (Phase 4 default for adapters). */
  useMock?: boolean;
}

export interface ProviderSourceMeta {
  provider: string;
  operation: string;
  capability: ProviderCapability;
  credentialEnvVar?: string;
  fetchedAt: string;
  cacheHit: boolean;
  fromDedupe: boolean;
}

export type EngineResult<T> =
  | {
      ok: true;
      data: T;
      source: ProviderSourceMeta;
      latencyMs: number;
    }
  | {
      ok: false;
      errorClass: ErrorClass;
      message: string;
      retryable: boolean;
      statusCode?: number;
      retryAfterMs?: number;
    };

export interface Clock {
  now(): Date;
  sleep(ms: number): Promise<void>;
}
