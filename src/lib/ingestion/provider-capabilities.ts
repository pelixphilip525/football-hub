/**
 * Provider capability matrix for player/coach/squad operations.
 * Classifications are from docs + Phase 6.x observed evidence — not live probes.
 */
export type CapabilityStatus =
  | "verified_supported"
  | "restricted"
  | "unknown"
  | "unsupported";

export type CapabilityRow = {
  provider: string;
  operation: string;
  status: CapabilityStatus;
  notes: string;
};

export const PLAYER_COACH_CAPABILITY_MATRIX: CapabilityRow[] = [
  {
    provider: "api_football",
    operation: "teams/players (squad by league+season)",
    status: "restricted",
    notes:
      "Free plan observed to allow teams endpoint only for seasons 2022–2024; current 2025/2026 squads blocked",
  },
  {
    provider: "api_football",
    operation: "players (by id)",
    status: "unknown",
    notes: "Credential valid but current-season player detail access not verified in Phase 6.2",
  },
  {
    provider: "api_football",
    operation: "coachs (by team)",
    status: "unknown",
    notes: "Not exercised in Phase 6.x; treat as unknown until authorized probe",
  },
  {
    provider: "football_data",
    operation: "competition teams (club roster)",
    status: "verified_supported",
    notes: "Free tier returned PPL/DED/PL etc. team lists in Phase 6.1/6.2",
  },
  {
    provider: "football_data",
    operation: "team squad / players",
    status: "restricted",
    notes: "Squad/player detail typically requires higher FD tiers; not verified on free keys",
  },
  {
    provider: "football_data",
    operation: "coach",
    status: "unsupported",
    notes: "No coach entity surface used in this codebase for FD free tier",
  },
  {
    provider: "openfootball",
    operation: "club squads (static JSON)",
    status: "unknown",
    notes: "Historical club/match datasets used for PL 2024/25; squad files exist upstream but not imported yet",
  },
  {
    provider: "wikidata",
    operation: "player / coach entities",
    status: "verified_supported",
    notes: "Normalizer present; useful for DOB/nationality enrichment; rate limits apply",
  },
  {
    provider: "statsbomb",
    operation: "open data competitions/events",
    status: "verified_supported",
    notes: "Open Data competitions are limited; player names in lineups/events where competition is open",
  },
  {
    provider: "statsbomb",
    operation: "current top-flight squads",
    status: "unsupported",
    notes: "Open Data does not cover current PL/LaLiga/etc. full seasons as a live roster source",
  },
];

export function capabilityFor(
  provider: string,
  operationSubstring: string,
): CapabilityRow | undefined {
  const p = provider.toLowerCase();
  const op = operationSubstring.toLowerCase();
  return PLAYER_COACH_CAPABILITY_MATRIX.find(
    (r) =>
      r.provider === p && r.operation.toLowerCase().includes(op),
  );
}
