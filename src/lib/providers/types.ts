import type { ProviderCode } from "@/types/canonical";

/**
 * Provider-independent adapter contract.
 * Provider-specific payloads must never reach frontend components.
 */

export type InformationCategory =
  | "competitions"
  | "teams"
  | "players"
  | "fixtures"
  | "live_scores"
  | "events"
  | "lineups"
  | "statistics"
  | "standings"
  | "transfers"
  | "injuries"
  | "news"
  | "media"
  | "historical";

export interface ProviderQuotaProfile {
  requestsPerDay?: number;
  requestsPerMinute?: number;
  resetTimezone?: string;
  notes?: string;
}

export interface ProviderAdapterMeta {
  code: ProviderCode;
  displayName: string;
  supportedEndpoints: string[];
  informationCategories: InformationCategory[];
  availableCompetitionsNote: string;
  availableSeasonsNote: string;
  dataFreshnessNote: string;
  authentication: "api_key" | "oauth" | "none" | "mixed";
  quota: ProviderQuotaProfile;
  usageRestrictions: string[];
}

export interface ProviderAdapter {
  meta: ProviderAdapterMeta;
  /** Health check without heavy quota usage — Phase 4+. */
  ping?: () => Promise<{ ok: boolean; message?: string }>;
}
