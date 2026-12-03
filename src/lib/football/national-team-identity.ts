/**
 * National-team identity rules. Name similarity is not sufficient.
 * A country row is not a national team. England, Scotland, Wales and
 * Northern Ireland stay separate associations. No production writes.
 */

export type NationalIdentityDecision = {
  decision: "ready" | "attach" | "defer";
  reason: string;
  associationCode: string | null;
};

export type NationalCandidate = {
  id: string;
  teamKind: "club" | "national";
  name: string;
  fifaCode: string | null;
  associationName: string | null;
};

const HOME_NATIONS: Record<string, { fifa: string; association: string }> = {
  england: { fifa: "ENG", association: "England" },
  scotland: { fifa: "SCO", association: "Scotland" },
  wales: { fifa: "WAL", association: "Wales" },
  "northern ireland": { fifa: "NIR", association: "Northern Ireland" },
};

const HISTORICAL_PAIRS = [
  ["Germany", "West Germany"],
  ["Germany", "East Germany"],
  ["Yugoslavia", "Serbia"],
  ["Soviet Union", "Russia"],
  ["Czechoslovakia", "Czech Republic"],
  ["Czechoslovakia", "Slovakia"],
];

export function homeNationFromName(name: string) {
  return HOME_NATIONS[name.trim().toLowerCase()] ?? null;
}

export function isUnitedKingdomSubstitute(name: string) {
  return ["united kingdom", "uk", "great britain"].includes(name.trim().toLowerCase());
}

export function decideNationalTeamIdentity(input: {
  name: string;
  fifaCode: string | null;
  associationName: string | null;
  externalId: string | null;
  externalOwnerId: string | null;
  candidates: NationalCandidate[];
  successorEvidence: boolean;
}): NationalIdentityDecision {
  if (isUnitedKingdomSubstitute(input.name)) {
    return { decision: "defer", reason: "not_a_single_association", associationCode: null };
  }
  const owned = input.externalId && input.externalOwnerId
    ? input.candidates.find((row) => row.id === input.externalOwnerId)
    : undefined;
  if (owned?.teamKind === "club") {
    return { decision: "defer", reason: "external_id_owned_by_club", associationCode: input.fifaCode };
  }
  if (owned?.teamKind === "national") {
    return { decision: "attach", reason: "exact_provider_id", associationCode: owned.fifaCode };
  }
  const home = homeNationFromName(input.name);
  if (home && input.fifaCode && input.fifaCode !== home.fifa) {
    return { decision: "defer", reason: "fifa_code_disagrees_with_association", associationCode: home.fifa };
  }
  const historical = HISTORICAL_PAIRS.find((pair) => pair.includes(input.name));
  if (historical && !input.successorEvidence) {
    const other = historical.find((name) => name !== input.name)!;
    const collided = input.candidates.some(
      (row) => row.teamKind === "national" && row.name === other,
    );
    if (collided || input.name === "West Germany" || input.name === "East Germany" || input.name === "Yugoslavia" || input.name === "Soviet Union" || input.name === "Czechoslovakia") {
      return { decision: "defer", reason: "historical_association_unresolved", associationCode: input.fifaCode };
    }
  }
  if (!input.externalId && !input.fifaCode && !input.associationName) {
    return { decision: "defer", reason: "name_only", associationCode: null };
  }
  const clubNameHit = input.candidates.find((row) => row.teamKind === "club" && row.name === input.name);
  if (clubNameHit && !input.fifaCode) {
    return { decision: "defer", reason: "name_matches_club", associationCode: null };
  }
  if (input.candidates.filter((row) => row.teamKind === "national" && row.name === input.name).length > 1) {
    return { decision: "defer", reason: "ambiguous_national_name", associationCode: input.fifaCode };
  }
  const association = input.associationName ?? home?.association ?? null;
  const code = input.fifaCode ?? home?.fifa ?? null;
  if (!association || !code) {
    return { decision: "defer", reason: "association_not_verified", associationCode: code };
  }
  return { decision: "ready", reason: "association_and_code", associationCode: code };
}

export function tournamentEdition(input: {
  competitionSlug: string;
  officialEdition: string;
  kickoffYear: number | null;
}) {
  const euro2020 = input.competitionSlug === "uefa-european-championship" && input.officialEdition === "2020";
  return {
    edition: input.officialEdition,
    label: euro2020 ? "UEFA Euro 2020" : input.officialEdition,
    kickoffYearDefinesEdition: false,
    playedAcrossCalendarYear: euro2020 && input.kickoffYear === 2021,
  };
}
