export const MEDIA_DISCOVERY_KINDS = [
  "club_crest",
  "national_emblem",
  "competition_logo",
  "player_photograph",
  "coach_photograph",
  "stadium_photograph",
  "country_flag",
  "trophy_image",
  "historical_image",
] as const;

export function acceptMediaCandidate(input: { identityVerified: boolean; license: string | null }) {
  if (!input.identityVerified) return { accept: false as const, reason: "identity_unverified" };
  if (!input.license || !input.license.trim()) return { accept: false as const, reason: "license_missing" };
  return { accept: true as const, reason: "licensed" };
}

export function mediaDiscoveryPlan() {
  return {
    retrieval: false as const,
    externalHttp: 0,
    productionWrites: false as const,
    kinds: MEDIA_DISCOVERY_KINDS,
    approval: "OWNER_MEDIA_COLLECT_OK",
    note: "Identity and license checks stay in the existing media gates. No image bytes are requested.",
  };
}
