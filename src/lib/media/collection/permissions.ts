/**
 * Image-use permissions. API access is not copyright permission.
 * Unknown actions fail closed.
 */

export type MediaPermissionAction = "display" | "cache" | "download" | "modify" | "redistribute";

export type ProviderPermission = {
  provider: string;
  enabled: boolean;
  actions: Record<MediaPermissionAction, boolean | "per_file">;
  commercial: boolean | "per_file" | "unknown";
  attribution: "required" | "per_file" | "none" | "unknown";
  evidence: string;
};

export const PROVIDER_PERMISSIONS: readonly ProviderPermission[] = [
  {
    provider: "wikimedia_commons",
    enabled: true,
    actions: { display: "per_file", cache: "per_file", download: "per_file", modify: "per_file", redistribute: "per_file" },
    commercial: "per_file",
    attribution: "per_file",
    evidence: "Each Commons file is accepted only by decideReuseLicense. Fair-use and non-commercial licenses are rejected.",
  },
  {
    provider: "wikidata",
    enabled: true,
    actions: { display: false, cache: true, download: false, modify: false, redistribute: false },
    commercial: "unknown",
    attribution: "required",
    evidence: "Wikidata supplies identifiers and file titles. Image bytes come from Commons, not from Wikidata.",
  },
  {
    provider: "api_football",
    enabled: false,
    actions: { display: false, cache: false, download: false, modify: false, redistribute: false },
    commercial: "unknown",
    attribution: "unknown",
    evidence: "A fixture API subscription does not grant permission to copy provider images into R2.",
  },
  {
    provider: "football_data",
    enabled: false,
    actions: { display: false, cache: false, download: false, modify: false, redistribute: false },
    commercial: "unknown",
    attribution: "unknown",
    evidence: "Football-Data.org access does not grant image copyright or redistribution rights.",
  },
  {
    provider: "thesportsdb",
    enabled: false,
    actions: { display: false, cache: false, download: false, modify: false, redistribute: false },
    commercial: "unknown",
    attribution: "unknown",
    evidence: "No project evidence currently documents TheSportsDB image redistribution terms.",
  },
  {
    provider: "openfootball",
    enabled: false,
    actions: { display: false, cache: false, download: false, modify: false, redistribute: false },
    commercial: "unknown",
    attribution: "unknown",
    evidence: "OpenFootball supplies CC0 fixture data, not a licensed photograph collection.",
  },
  {
    provider: "official_organization",
    enabled: false,
    actions: { display: false, cache: false, download: false, modify: false, redistribute: false },
    commercial: "unknown",
    attribution: "unknown",
    evidence: "Official sites stay disabled until a specific permission record is added.",
  },
];

export function providerPermission(provider: string) {
  return PROVIDER_PERMISSIONS.find((item) => item.provider === provider) ?? null;
}

export function assertMediaPermission(provider: string, action: MediaPermissionAction) {
  const permission = providerPermission(provider);
  if (!permission || !permission.enabled) {
    return { allowed: false as const, reason: "provider_not_enabled" };
  }
  const value = permission.actions[action];
  if (value === true || value === "per_file") return { allowed: true as const, mode: value };
  return { allowed: false as const, reason: "permission_denied" };
}
