/**
 * Multi-evidence branding identity resolution.
 * A name or a numerical score never accepts an entity on its own.
 */

export const RESOLUTION_VERSION = "6.5a1.1";

export type EvidenceStatus =
  | "verified_exact"
  | "verified_composite"
  | "ambiguous"
  | "conflicting"
  | "insufficient_evidence"
  | "not_found";

export type BrandingEntityKind = "club" | "competition" | "national_team";

export type TypePolicy = {
  clubClasses: string[];
  rejectedClubClasses: string[];
  menNationalClasses: string[];
  competitionClasses: string[];
  federationClasses: string[];
};

export type CanonicalIdentity = {
  entityId: string;
  entityKind: BrandingEntityKind;
  slug: string;
  name: string;
  countryCode: string | null;
  city: string | null;
  foundedYear: number | null;
  websiteHost: string | null;
  stadiumName: string | null;
  organizerName: string | null;
  competitionType: "league" | "cup" | null;
  confederationCode: string | null;
  gender: "men" | "women" | "unknown";
  level: "senior" | "reserve" | "youth" | "unknown";
  archived: boolean;
  existingWikidataId: string | null;
  providerIds: Array<{ provider: string; externalId: string; propertyId: string | null }>;
};

export type WikidataCandidate = {
  qid: string;
  classes: string[];
  countryCode: string | null;
  city: string | null;
  foundedYear: number | null;
  websiteHost: string | null;
  stadiumName: string | null;
  organizerName: string | null;
  competitionType: "league" | "cup" | null;
  confederationCode: string | null;
  gender: "men" | "women" | "unknown";
  level: "senior" | "reserve" | "youth" | "unknown";
  defunct: boolean;
  names: string[];
  logoTitle: string | null;
  flagTitle: string | null;
  providerValues: Array<{ propertyId: string; value: string }>;
  evidenceUrls: string[];
  revision: string | null;
};

export type IdentityDecisionRecord = {
  entityId: string;
  proposedQid: string | null;
  entityKind: BrandingEntityKind;
  status: EvidenceStatus;
  method: string | null;
  matching: string[];
  contradictory: string[];
  missing: string[];
  evidenceUrls: string[];
  revision: string | null;
  explanation: string;
  reviewScore: number | null;
};

export type MappingRow = {
  providerCode: string;
  entityKind: string;
  externalId: string;
  canonicalEntityId: string;
};

const GENERIC_TOKENS = new Set(["fc", "cf", "sc", "ac", "club", "afc", "the", "de", "da"]);

export function normalizeIdentityText(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function websiteHost(value: string | null | undefined) {
  if (!value) return null;
  try {
    const withProtocol = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    const host = new URL(withProtocol).hostname.toLowerCase().replace(/^www\./, "");
    return host || null;
  } catch {
    return null;
  }
}

export function namesCompatible(left: string, right: string) {
  const a = normalizeIdentityText(left);
  const b = normalizeIdentityText(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const tokens = (value: string) => value.split(" ").filter((token) => token.length > 2 && !GENERIC_TOKENS.has(token));
  const leftTokens = tokens(a);
  const rightTokens = new Set(tokens(b));
  if (leftTokens.length === 0 || rightTokens.size === 0) return false;
  const shared = leftTokens.filter((token) => rightTokens.has(token));
  return shared.length >= 2 || (shared.length === 1 && leftTokens.length === 1 && rightTokens.size === 1);
}

export function classifyBrandingImage(candidate: Pick<WikidataCandidate, "logoTitle" | "flagTitle">) {
  const logo = candidate.logoTitle ?? "";
  if (/flag of/i.test(logo) || /flag of/i.test(candidate.flagTitle ?? "")) {
    if (!logo || /flag of/i.test(logo)) return "country_flag_not_an_emblem" as const;
  }
  if (!candidate.logoTitle) return candidate.flagTitle ? "flag_is_not_an_emblem" as const : "logo_not_present" as const;
  if (/stadium|sponsor/i.test(candidate.logoTitle)) return "unrelated_image" as const;
  return "logo_property" as const;
}

function same(left: string | null, right: string | null) {
  const a = normalizeIdentityText(left);
  const b = normalizeIdentityText(right);
  return Boolean(a && b && a === b);
}

function typeAccepted(canonical: CanonicalIdentity, candidate: WikidataCandidate, policy: TypePolicy) {
  const classes = new Set(candidate.classes.map((item) => normalizeIdentityText(item)));
  const has = (labels: string[]) => labels.some((label) => classes.has(normalizeIdentityText(label)));
  if (canonical.entityKind === "club") {
    if (!has(policy.clubClasses) || has(policy.rejectedClubClasses)) return false;
    if (canonical.gender === "men" && candidate.gender === "women") return false;
    if (canonical.level === "senior" && (candidate.level === "reserve" || candidate.level === "youth")) return false;
    return true;
  }
  if (canonical.entityKind === "national_team") {
    return canonical.gender !== "women" && candidate.gender !== "women" && has(policy.menNationalClasses);
  }
  if (has(policy.federationClasses) && !has(policy.competitionClasses)) return false;
  return has(policy.competitionClasses);
}

function contradictions(canonical: CanonicalIdentity, candidate: WikidataCandidate) {
  const found: string[] = [];
  if (canonical.countryCode && candidate.countryCode && canonical.countryCode.toUpperCase() !== candidate.countryCode.toUpperCase()) {
    found.push("country");
  }
  if (canonical.foundedYear !== null && candidate.foundedYear !== null && canonical.foundedYear !== candidate.foundedYear) {
    found.push("founded_year");
  }
  if (canonical.gender !== "unknown" && candidate.gender !== "unknown" && canonical.gender !== candidate.gender) {
    found.push("gender");
  }
  if (canonical.level !== "unknown" && candidate.level !== "unknown" && canonical.level !== candidate.level) {
    found.push("level");
  }
  if (canonical.competitionType && candidate.competitionType && canonical.competitionType !== candidate.competitionType) {
    found.push("competition_type");
  }
  if (canonical.city && candidate.city && !same(canonical.city, candidate.city)) found.push("city");
  if (canonical.stadiumName && candidate.stadiumName && !same(canonical.stadiumName, candidate.stadiumName)) found.push("stadium");
  if (canonical.websiteHost && candidate.websiteHost && canonical.websiteHost !== candidate.websiteHost) found.push("website");
  if (canonical.organizerName && candidate.organizerName && !same(canonical.organizerName, candidate.organizerName)) found.push("organizer");
  if (canonical.entityKind === "competition" && canonical.archived !== candidate.defunct) found.push("archived_state");
  return found;
}

function matches(canonical: CanonicalIdentity, candidate: WikidataCandidate) {
  const found: string[] = ["entity_type"];
  if (canonical.countryCode && candidate.countryCode && canonical.countryCode.toUpperCase() === candidate.countryCode.toUpperCase()) found.push("country");
  if (canonical.foundedYear !== null && canonical.foundedYear === candidate.foundedYear) found.push("founded_year");
  if (canonical.websiteHost && candidate.websiteHost && canonical.websiteHost === candidate.websiteHost) found.push("website");
  if (same(canonical.city, candidate.city)) found.push("city");
  if (same(canonical.stadiumName, candidate.stadiumName)) found.push("stadium");
  if (same(canonical.organizerName, candidate.organizerName)) found.push("organizer");
  if (canonical.confederationCode && candidate.confederationCode && canonical.confederationCode === candidate.confederationCode) found.push("confederation");
  if (candidate.names.some((name) => namesCompatible(canonical.name, name))) found.push("compatible_name");
  return found;
}

function missing(canonical: CanonicalIdentity, candidate: WikidataCandidate) {
  const absent: string[] = [];
  if (!canonical.countryCode || !candidate.countryCode) absent.push("country");
  if (canonical.foundedYear === null || candidate.foundedYear === null) absent.push("founded_year");
  if (!canonical.websiteHost || !candidate.websiteHost) absent.push("website");
  if (!canonical.city || !candidate.city) absent.push("city");
  if (!canonical.stadiumName || !candidate.stadiumName) absent.push("stadium");
  return absent;
}

function record(
  canonical: CanonicalIdentity,
  status: EvidenceStatus,
  method: string | null,
  candidate: WikidataCandidate | null,
  explanation: string,
  contradictory: string[] = [],
): IdentityDecisionRecord {
  return {
    entityId: canonical.entityId,
    proposedQid: candidate?.qid ?? null,
    entityKind: canonical.entityKind,
    status,
    method,
    matching: candidate ? matches(canonical, candidate) : [],
    contradictory,
    missing: candidate ? missing(canonical, candidate) : [],
    evidenceUrls: candidate?.evidenceUrls ?? [],
    revision: candidate?.revision ?? null,
    explanation,
    reviewScore: candidate ? matches(canonical, candidate).length : null,
  };
}

export function decideIdentity(input: {
  canonical: CanonicalIdentity;
  candidates: WikidataCandidate[];
  policy: TypePolicy;
  qidOwners?: Record<string, string>;
}): IdentityDecisionRecord {
  const owners = input.qidOwners ?? {};
  if (input.candidates.length === 0) {
    return record(input.canonical, "not_found", null, null, "No Wikidata candidate was returned.");
  }
  const ownedElsewhere = input.candidates.filter((candidate) => {
    const owner = owners[candidate.qid];
    return owner !== undefined && owner !== input.canonical.entityId;
  });
  if (ownedElsewhere.length > 0 && ownedElsewhere.length === input.candidates.length) {
    return record(input.canonical, "conflicting", null, ownedElsewhere[0] ?? null, "The proposed QID is already mapped to another canonical entity.", ["qid_owner"]);
  }
  const available = input.candidates.filter((candidate) => {
    const owner = owners[candidate.qid];
    return owner === undefined || owner === input.canonical.entityId;
  });
  const typed = available.filter((candidate) => typeAccepted(input.canonical, candidate, input.policy));
  const contradictory = typed.flatMap((candidate) => contradictions(input.canonical, candidate).map((field) => ({ candidate, field })));
  const clean = typed.filter((candidate) => contradictions(input.canonical, candidate).length === 0);
  if (input.canonical.existingWikidataId) {
    const existing = clean.find((candidate) => candidate.qid === input.canonical.existingWikidataId);
    if (existing) return record(input.canonical, "verified_exact", "existing_qid", existing, "The stored Wikidata QID matches one compatible candidate.");
    return record(input.canonical, "conflicting", null, typed[0] ?? available[0] ?? null, "The stored Wikidata QID does not match a compatible candidate.", ["existing_qid"]);
  }
  const providerHit = unique(clean, (candidate) => input.canonical.providerIds.some((provider) => provider.propertyId
    && candidate.providerValues.some((value) => value.propertyId === provider.propertyId && value.value === provider.externalId)));
  if (providerHit) return record(input.canonical, "verified_exact", "provider_identifier", providerHit, "One candidate carries the verified provider identifier.");
  const providerCount = clean.filter((candidate) => input.canonical.providerIds.some((provider) => provider.propertyId
    && candidate.providerValues.some((value) => value.propertyId === provider.propertyId && value.value === provider.externalId))).length;
  if (providerCount > 1) {
    return record(input.canonical, "ambiguous", null, null, "More than one candidate carries the same provider identifier.");
  }
  if (clean.length > 1) {
    return record(input.canonical, "ambiguous", null, null, "More than one candidate passes the mandatory checks. The highest attribute count is not accepted.");
  }
  const only = clean[0];
  if (only) {
    const websiteAgrees = Boolean(input.canonical.websiteHost
      && only.websiteHost === input.canonical.websiteHost
      && (same(input.canonical.countryCode, only.countryCode) || input.canonical.foundedYear === only.foundedYear || same(input.canonical.city, only.city) || same(input.canonical.stadiumName, only.stadiumName)));
    if (websiteAgrees) return record(input.canonical, "verified_composite", "official_website", only, "The official website matches and an independent attribute agrees.");
    const foundedAgrees = Boolean(input.canonical.countryCode
      && only.countryCode
      && input.canonical.countryCode.toUpperCase() === only.countryCode.toUpperCase()
      && input.canonical.foundedYear !== null
      && input.canonical.foundedYear === only.foundedYear
      && (same(input.canonical.city, only.city) || same(input.canonical.stadiumName, only.stadiumName) || (input.canonical.websiteHost && only.websiteHost === input.canonical.websiteHost)));
    if (foundedAgrees) return record(input.canonical, "verified_composite", "country_founded_attribute", only, "Country, founding year, and another independent attribute identify one candidate.");
    const placeAgrees = Boolean(input.canonical.countryCode
      && only.countryCode
      && input.canonical.countryCode.toUpperCase() === only.countryCode.toUpperCase()
      && same(input.canonical.city, only.city)
      && same(input.canonical.stadiumName, only.stadiumName)
      && only.names.some((name) => namesCompatible(input.canonical.name, name)));
    if (placeAgrees) return record(input.canonical, "verified_composite", "country_city_stadium", only, "Country, city, stadium, and a compatible name identify one candidate.");
    if (input.canonical.entityKind === "competition") {
      const competitionAgrees = Boolean(same(input.canonical.organizerName, only.organizerName)
        && (same(input.canonical.countryCode, only.countryCode) || (input.canonical.confederationCode && only.confederationCode === input.canonical.confederationCode))
        && input.canonical.competitionType
        && only.competitionType === input.canonical.competitionType
        && only.names.some((name) => namesCompatible(input.canonical.name, name)));
      if (competitionAgrees) return record(input.canonical, "verified_composite", "organizer_geography_type", only, "Organizer, geography, competition type, and a compatible name identify one candidate.");
    }
  }
  if (contradictory.length > 0 && clean.length === 0) {
    return record(input.canonical, "conflicting", null, contradictory[0]?.candidate ?? null, "Compatible candidates contradict a mandatory attribute.", [...new Set(contradictory.map((item) => item.field))]);
  }
  if (clean.length > 1) return record(input.canonical, "ambiguous", null, null, "More than one candidate passes the mandatory checks. The highest attribute count is not accepted.");
  if (typed.length === 0) return record(input.canonical, "insufficient_evidence", null, null, "No candidate satisfies the mandatory entity type.");
  return record(input.canonical, "insufficient_evidence", null, clean[0] ?? null, "A type-compatible candidate lacks the required corroborating attributes.");
}

export function planWikidataMapping(input: {
  decision: IdentityDecisionRecord;
  existing: MappingRow[];
  entityKind: string;
}) {
  if (input.decision.status !== "verified_exact" && input.decision.status !== "verified_composite") {
    return { action: "skip" as const, reason: input.decision.status };
  }
  if (!input.decision.proposedQid) return { action: "skip" as const, reason: "missing_qid" };
  const sameProvider = input.existing.filter((row) => row.providerCode === "wikidata" && row.entityKind === input.entityKind);
  const sameExternal = sameProvider.find((row) => row.externalId === input.decision.proposedQid);
  if (sameExternal && sameExternal.canonicalEntityId === input.decision.entityId) return { action: "replay" as const, reason: "mapping_exists" };
  if (sameExternal) return { action: "reject" as const, reason: "qid_mapped_elsewhere" };
  const otherQid = sameProvider.find((row) => row.canonicalEntityId === input.decision.entityId && row.externalId !== input.decision.proposedQid);
  if (otherQid) return { action: "reject" as const, reason: "existing_wikidata_mapping" };
  const protectedProvider = input.existing.find((row) => row.canonicalEntityId === input.decision.entityId && (row.providerCode === "football_data" || row.providerCode === "api_football"));
  if (protectedProvider && protectedProvider.externalId === input.decision.proposedQid) {
    return { action: "reject" as const, reason: "would_replace_provider_mapping" };
  }
  return { action: "insert" as const, reason: "additive_wikidata_mapping" };
}
