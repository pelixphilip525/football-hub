/**
 * Crests attach only to an existing canonical entity.
 * Display name is not an identity key.
 */

export type IdentityEvidence = {
  entityId: string;
  entityKind: "competition" | "club" | "national_team";
  externalProvider: string | null;
  externalId: string | null;
  wikidataId: string | null;
  fifaCode: string | null;
};

export type IdentityDecision =
  | { accepted: true; entityId: string }
  | { accepted: false; reason: string };

export function resolveBrandingIdentity(input: {
  candidate: IdentityEvidence;
  matchedOn: "external_id" | "fifa_code" | "wikidata_id" | "display_name";
  ambiguous: boolean;
  archivedCompetition: boolean;
  germanOrAustrian?: "DE" | "AT" | null;
  expectedCountry?: "DE" | "AT" | null;
}): IdentityDecision {
  if (input.matchedOn === "display_name") return { accepted: false, reason: "name_only_match" };
  if (input.ambiguous) return { accepted: false, reason: "ambiguous_identity" };
  if (input.archivedCompetition) return { accepted: false, reason: "archived_competition" };
  if (input.expectedCountry && input.germanOrAustrian && input.expectedCountry !== input.germanOrAustrian) {
    return { accepted: false, reason: "competition_country_mismatch" };
  }
  if (!input.candidate.externalId && !input.candidate.wikidataId && !input.candidate.fifaCode) {
    return { accepted: false, reason: "no_verified_identifier" };
  }
  return { accepted: true, entityId: input.candidate.entityId };
}
