import type { ProviderCode } from "@/types/canonical";
import type { ProviderRuntimeConfig } from "./types";

/**
 * Runtime provider registry.
 * Quota numbers are conservative/unverified defaults — not claimed official free-tier figures.
 */
const PROVIDERS: ProviderRuntimeConfig[] = [
  {
    code: "api_football",
    displayName: "API-Football",
    kind: "authenticated_rest",
    baseUrl: "https://v3.football.api-sports.io",
    allowedHosts: ["v3.football.api-sports.io", "api-football-v1.p.rapidapi.com"],
    authMethod: "api_key_header",
    authParamName: "x-apisports-key",
    requiresCredential: true,
    enabled: true,
    defaultTimeoutMs: 30_000,
    maxRetries: 3,
    quotaNotes:
      "Unverified conservative shared default. Account/plan bound — multiple keys may share one allowance. Do not assume 1 key = 1 independent quota.",
    defaultDailyLimit: 100,
    defaultMinuteLimit: 10,
    resetTimezone: "UTC",
    licensingNotes: [
      "Respect API-Sports / API-Football ToS.",
      "Do not expose keys to the browser.",
    ],
  },
  {
    code: "football_data",
    displayName: "Football-Data.org",
    kind: "authenticated_rest",
    baseUrl: "https://api.football-data.org/v4",
    allowedHosts: ["api.football-data.org"],
    authMethod: "api_key_header",
    authParamName: "X-Auth-Token",
    requiresCredential: true,
    enabled: true,
    defaultTimeoutMs: 30_000,
    maxRetries: 3,
    quotaNotes:
      "Internal daily safety budget (not a verified provider daily entitlement). Documented free-tier signal in-repo is ~10/min. Phase 6.3C.2 raised SqlStore/code defaultDailyLimit to 100 while retaining minute_limit=10; counters must not be reset. Keys sharing an account share quota.",
    defaultDailyLimit: 100,
    defaultMinuteLimit: 10,
    resetTimezone: "UTC",
    licensingNotes: [
      "Follow Football-Data.org terms for display and commercial use.",
    ],
  },
  {
    code: "wikidata",
    displayName: "Wikidata",
    kind: "sparql",
    baseUrl: "https://query.wikidata.org",
    allowedHosts: ["query.wikidata.org", "www.wikidata.org"],
    authMethod: "none",
    requiresCredential: false,
    enabled: true,
    defaultTimeoutMs: 45_000,
    maxRetries: 2,
    quotaNotes: "Public SPARQL — polite rate limiting only; no API key quota group.",
    defaultDailyLimit: null,
    defaultMinuteLimit: 30,
    resetTimezone: "UTC",
    userAgent: "FootballHub/0.1 (phase4; contact via project ops)",
    licensingNotes: ["Attribute Wikidata; verify contested claims."],
  },
  {
    code: "wikimedia_commons",
    displayName: "Wikimedia Commons",
    kind: "public_rest",
    baseUrl: "https://commons.wikimedia.org",
    allowedHosts: ["commons.wikimedia.org", "upload.wikimedia.org", "thumb.wikimedia.org"],
    authMethod: "none",
    requiresCredential: false,
    enabled: true,
    defaultTimeoutMs: 30_000,
    maxRetries: 2,
    quotaNotes: "Public MediaWiki API — throttle; verify licenses before storage.",
    defaultDailyLimit: null,
    defaultMinuteLimit: 60,
    resetTimezone: "UTC",
    userAgent: "FootballHub/0.1 (phase4; contact via project ops)",
    licensingNotes: [
      "Verify publication rights before storing in R2.",
      "Store license/attribution with media records.",
    ],
  },
  {
    code: "openfootball",
    displayName: "OpenFootball",
    kind: "static_dataset",
    baseUrl: "https://raw.githubusercontent.com",
    allowedHosts: ["raw.githubusercontent.com", "github.com"],
    authMethod: "none",
    requiresCredential: false,
    enabled: true,
    defaultTimeoutMs: 30_000,
    maxRetries: 2,
    quotaNotes: "Static GitHub raw datasets — not a live score provider.",
    defaultDailyLimit: null,
    defaultMinuteLimit: 30,
    resetTimezone: "UTC",
    licensingNotes: ["Respect dataset licenses per repository."],
  },
  {
    code: "statsbomb",
    displayName: "StatsBomb Open Data",
    kind: "static_dataset",
    baseUrl: "https://raw.githubusercontent.com",
    allowedHosts: ["raw.githubusercontent.com", "github.com"],
    authMethod: "none",
    requiresCredential: false,
    enabled: true,
    defaultTimeoutMs: 30_000,
    maxRetries: 2,
    quotaNotes: "Open-data GitHub releases — limited competitions only.",
    defaultDailyLimit: null,
    defaultMinuteLimit: 30,
    resetTimezone: "UTC",
    licensingNotes: [
      "Comply with StatsBomb open data license and attribution.",
    ],
  },
];

const byCode = new Map(PROVIDERS.map((p) => [p.code, p]));

export function listProviders(): readonly ProviderRuntimeConfig[] {
  return PROVIDERS;
}

export function getProvider(
  code: string,
): ProviderRuntimeConfig | undefined {
  return byCode.get(code);
}

export function requireProvider(code: string): ProviderRuntimeConfig {
  const p = getProvider(code);
  if (!p) {
    throw new Error(`Unknown provider: ${code}`);
  }
  if (!p.enabled) {
    throw new Error(`Provider disabled: ${code}`);
  }
  return p;
}

export function isHostAllowed(provider: ProviderRuntimeConfig, host: string): boolean {
  const h = host.toLowerCase();
  return provider.allowedHosts.some((allowed) => allowed.toLowerCase() === h);
}

export function authenticatedProviderCodes(): ProviderCode[] {
  return PROVIDERS.filter((p) => p.requiresCredential).map(
    (p) => p.code as ProviderCode,
  );
}
