/** Pure identity decision for the four deferred Champions League clubs. */

export type IdentityCandidate = {
  id: string;
  name: string;
  iso2: string | null;
  competitionSlugs: string[];
};

export type IdentityInput = {
  fdName: string;
  fdId: string;
  expectedIso2: "ES" | "BE" | "SCT";
  candidates: IdentityCandidate[];
  fdIdOwnerId: string | null;
  openFootballCountry: "ESP" | "BEL" | "SCO" | null;
  domesticExternalId: string | null;
};

export type IdentityDecision = {
  decision: "attach" | "defer";
  reason: string;
  clubId: string | null;
};

export function decideClubIdentity(input: IdentityInput): IdentityDecision {
  const exact = input.candidates.filter((club) => club.name === input.fdName);
  if (exact.length !== 1) {
    return { decision: "defer", reason: exact.length === 0 ? "club_missing" : "name_not_unique", clubId: null };
  }
  const club = exact[0]!;
  if (input.fdIdOwnerId && input.fdIdOwnerId !== club.id) {
    return { decision: "defer", reason: "mapping_owned_by_another_club", clubId: club.id };
  }
  if (input.fdIdOwnerId === club.id) {
    return { decision: "attach", reason: "mapping_already_present", clubId: club.id };
  }
  const domestic = Boolean(input.domesticExternalId) || club.competitionSlugs.length > 0;
  const tagged = input.openFootballCountry != null;
  if (!domestic && !tagged) {
    return { decision: "defer", reason: "name_only", clubId: club.id };
  }
  if (input.expectedIso2 === "ES" || input.expectedIso2 === "BE") {
    if (club.iso2 !== input.expectedIso2) {
      return { decision: "defer", reason: "country_mismatch", clubId: club.id };
    }
    const countryTag = input.expectedIso2 === "ES" ? "ESP" : "BEL";
    const domesticIdOk = input.domesticExternalId?.includes(input.expectedIso2 === "ES" ? ":es:" : ":be:") ?? false;
    const leagueOk =
      input.expectedIso2 === "ES"
        ? club.competitionSlugs.includes("primera-division")
        : club.competitionSlugs.includes("jupiler-pro-league");
    if (!(leagueOk && (tagged ? input.openFootballCountry === countryTag : domesticIdOk))) {
      return { decision: "defer", reason: "country_evidence_incomplete", clubId: club.id };
    }
    return { decision: "attach", reason: "country_league_and_second_source", clubId: club.id };
  }
  const scottishLeague = club.competitionSlugs.includes("premiership") && !club.competitionSlugs.includes("premier-league");
  if (club.iso2 !== "GB" || !scottishLeague || input.openFootballCountry !== "SCO") {
    return { decision: "defer", reason: "scotland_association_not_established", clubId: club.id };
  }
  return {
    decision: "attach",
    reason: "scottish_premiership_and_openfootball_sco_tag",
    clubId: club.id,
  };
}
