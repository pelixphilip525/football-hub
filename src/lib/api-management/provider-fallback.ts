import {
  getCapability,
  isCapabilityUsable,
  providersForCapability,
} from "./provider-capabilities";
import { getProvider } from "./provider-registry";
import type { ProviderCapability } from "./types";

export type FallbackCandidate = {
  provider: string;
  status: string;
  notes?: string;
};

/**
 * Capability-aware fallback ordering.
 * Does not merge incompatible statistics — callers must keep source metadata.
 */
export function listFallbackProviders(
  capability: ProviderCapability,
  preferred?: string[],
): FallbackCandidate[] {
  const codes = providersForCapability(capability);
  const ordered = [
    ...(preferred ?? []).filter((p) => codes.includes(p)),
    ...codes.filter((c) => !(preferred ?? []).includes(c)),
  ];
  return ordered.map((provider) => {
    const entry = getCapability(provider, capability);
    return {
      provider,
      status: entry.status,
      notes: entry.notes,
    };
  });
}

export function canFallbackTo(
  fromProvider: string,
  toProvider: string,
  capability: ProviderCapability,
): { ok: boolean; reason?: string } {
  if (fromProvider === toProvider) {
    return { ok: false, reason: "same_provider" };
  }
  if (!isCapabilityUsable(toProvider, capability)) {
    return { ok: false, reason: "capability_not_usable" };
  }
  const to = getProvider(toProvider);
  if (!to?.enabled) {
    return { ok: false, reason: "provider_disabled" };
  }
  // Statistical definition compatibility — refuse blind stats substitution
  if (
    capability === "player_statistics" ||
    capability === "team_statistics"
  ) {
    return {
      ok: false,
      reason: "incompatible_statistics_definitions",
    };
  }
  return { ok: true };
}
