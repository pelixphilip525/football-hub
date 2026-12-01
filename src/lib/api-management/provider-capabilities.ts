import type { CapabilityEntry, ProviderCapability } from "./types";

type Matrix = Record<string, CapabilityEntry[]>;

/**
 * Capability matrix — statuses are conservative.
 * "unknown" / "restricted" used where free-plan access is unverified.
 */
const MATRIX: Matrix = {
  api_football: [
    { capability: "provider_status", status: "supported" },
    { capability: "countries", status: "supported" },
    { capability: "competition_discovery", status: "supported", notes: "Plan-dependent leagues." },
    { capability: "teams", status: "supported" },
    { capability: "venues", status: "supported" },
    { capability: "historical_fixtures", status: "supported", notes: "Depth varies by league/plan." },
    { capability: "live_scores", status: "restricted", notes: "Live access depends on plan — unverified on free." },
    { capability: "match_events", status: "supported" },
    { capability: "lineups", status: "supported" },
    { capability: "team_statistics", status: "supported" },
    { capability: "player_statistics", status: "supported" },
    { capability: "standings", status: "supported" },
    { capability: "players", status: "supported" },
    { capability: "squads", status: "supported" },
    { capability: "coaches", status: "supported" },
    { capability: "transfers", status: "supported" },
    { capability: "top_scorers", status: "supported" },
    { capability: "top_assists", status: "supported" },
    { capability: "trophies", status: "supported" },
    { capability: "player_biographies", status: "restricted" },
    { capability: "coach_biographies", status: "restricted" },
    { capability: "stadium_metadata", status: "supported" },
    { capability: "media_metadata", status: "unsupported" },
    { capability: "historical_awards", status: "unknown" },
  ],
  football_data: [
    { capability: "competition_discovery", status: "supported" },
    { capability: "teams", status: "supported" },
    { capability: "historical_fixtures", status: "supported", notes: "Competition coverage plan-dependent." },
    { capability: "standings", status: "supported" },
    { capability: "top_scorers", status: "supported" },
    { capability: "person_info", status: "supported" },
    { capability: "live_scores", status: "restricted", notes: "Delayed/restricted scores on free tiers." },
    { capability: "match_events", status: "restricted" },
    { capability: "lineups", status: "restricted" },
    { capability: "player_statistics", status: "unsupported" },
    { capability: "media_metadata", status: "unsupported" },
  ],
  wikidata: [
    { capability: "sparql_query", status: "supported", notes: "Bounded queries only." },
    { capability: "countries", status: "supported" },
    { capability: "competition_discovery", status: "supported" },
    { capability: "teams", status: "supported" },
    { capability: "players", status: "supported" },
    { capability: "coaches", status: "supported" },
    { capability: "stadium_metadata", status: "supported" },
    { capability: "player_biographies", status: "supported" },
    { capability: "coach_biographies", status: "supported" },
    { capability: "historical_awards", status: "supported" },
    { capability: "live_scores", status: "unsupported" },
    { capability: "match_events", status: "unsupported" },
  ],
  wikimedia_commons: [
    { capability: "media_metadata", status: "supported", notes: "Metadata only in Phase 4 — no bulk download." },
    { capability: "live_scores", status: "unsupported" },
  ],
  openfootball: [
    { capability: "static_manifest", status: "supported" },
    { capability: "competition_discovery", status: "supported" },
    { capability: "historical_fixtures", status: "supported", notes: "Static datasets — not live." },
    { capability: "live_scores", status: "unsupported" },
  ],
  statsbomb: [
    { capability: "static_manifest", status: "supported" },
    { capability: "match_events", status: "supported", notes: "Open competitions only." },
    { capability: "lineups", status: "supported" },
    { capability: "historical_fixtures", status: "supported" },
    { capability: "live_scores", status: "unsupported" },
  ],
};

export function listCapabilities(providerCode: string): CapabilityEntry[] {
  return MATRIX[providerCode] ?? [];
}

export function getCapability(
  providerCode: string,
  capability: ProviderCapability,
): CapabilityEntry {
  const found = listCapabilities(providerCode).find((c) => c.capability === capability);
  return (
    found ?? {
      capability,
      status: "unknown",
      notes: "Not listed in Phase 4 matrix.",
    }
  );
}

export function isCapabilityUsable(
  providerCode: string,
  capability: ProviderCapability,
): boolean {
  const status = getCapability(providerCode, capability).status;
  return status === "supported" || status === "restricted";
}

export function providersForCapability(
  capability: ProviderCapability,
): string[] {
  return Object.keys(MATRIX).filter((code) => isCapabilityUsable(code, capability));
}
