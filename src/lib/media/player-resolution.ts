/**
 * Player photograph identity. A name, club, or score never accepts a person.
 * Club and competition branding rules are unchanged.
 */

import { namesCompatible, normalizeIdentityText, type EvidenceStatus } from "./resolution";

export const PLAYER_RESOLUTION_VERSION = "6.5b.1";

export type PlayerCanonical = {
  entityId: string;
  name: string;
  aliases: string[];
  dateOfBirth: string | null;
  nationalityCodes: string[];
  birthplace: string | null;
  clubHistory: Array<{ clubName: string; startDate: string | null }>;
  existingWikidataId: string | null;
  providerIds: Array<{ provider: string; externalId: string; propertyId: string | null }>;
};

export type PlayerCandidate = {
  qid: string;
  classes: string[];
  occupations: string[];
  dateOfBirth: string | null;
  birthPrecision: "day" | "year" | "unknown";
  nationalityCodes: string[];
  birthplace: string | null;
  teams: string[];
  names: string[];
  imageTitle: string | null;
  providerValues: Array<{ propertyId: string; value: string }>;
  evidenceUrls: string[];
  revision: string | null;
};

export type PlayerTypePolicy = {
  humanClasses: string[];
  footballOccupations: string[];
};

export type PlayerDecision = {
  entityId: string;
  proposedQid: string | null;
  status: EvidenceStatus;
  method: string | null;
  matching: string[];
  contradictory: string[];
  missing: string[];
  evidenceUrls: string[];
  revision: string | null;
  explanation: string;
};

function fullDate(value: string | null) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function sameText(left: string | null, right: string | null) {
  const a = normalizeIdentityText(left);
  const b = normalizeIdentityText(right);
  return Boolean(a && b && a === b);
}

function nameOk(canonical: PlayerCanonical, candidate: PlayerCandidate) {
  const names = [canonical.name, ...canonical.aliases];
  return candidate.names.some((candidateName) => names.some((name) => namesCompatible(name, candidateName)));
}

function nationalityOverlap(canonical: PlayerCanonical, candidate: PlayerCandidate) {
  const left = new Set(canonical.nationalityCodes.map((code) => code.toUpperCase()));
  return candidate.nationalityCodes.some((code) => left.has(code.toUpperCase()));
}

function clubOverlap(canonical: PlayerCanonical, candidate: PlayerCandidate) {
  return canonical.clubHistory.some((membership) => membership.startDate
    && candidate.teams.some((team) => namesCompatible(membership.clubName, team)));
}

function typed(candidate: PlayerCandidate, policy: PlayerTypePolicy) {
  const classes = new Set(candidate.classes.map((item) => normalizeIdentityText(item)));
  const occupations = new Set(candidate.occupations.map((item) => normalizeIdentityText(item)));
  const human = policy.humanClasses.some((label) => classes.has(normalizeIdentityText(label)));
  const football = policy.footballOccupations.some((label) => occupations.has(normalizeIdentityText(label)) || classes.has(normalizeIdentityText(label)));
  return human && football;
}

function record(
  canonical: PlayerCanonical,
  status: EvidenceStatus,
  method: string | null,
  candidate: PlayerCandidate | null,
  explanation: string,
  contradictory: string[] = [],
): PlayerDecision {
  const matching: string[] = [];
  if (candidate && typed(candidate, { humanClasses: candidate.classes, footballOccupations: candidate.occupations })) matching.push("entity_type");
  if (candidate && nameOk(canonical, candidate)) matching.push("name");
  if (candidate && fullDate(canonical.dateOfBirth) && fullDate(canonical.dateOfBirth) === candidate.dateOfBirth && candidate.birthPrecision === "day") matching.push("date_of_birth");
  if (candidate && nationalityOverlap(canonical, candidate)) matching.push("nationality");
  if (candidate && sameText(canonical.birthplace, candidate.birthplace)) matching.push("birthplace");
  if (candidate && clubOverlap(canonical, candidate)) matching.push("dated_club");
  return {
    entityId: canonical.entityId,
    proposedQid: candidate?.qid ?? null,
    status,
    method,
    matching,
    contradictory,
    missing: [
      ...(canonical.dateOfBirth ? [] : ["date_of_birth"]),
      ...(canonical.nationalityCodes.length ? [] : ["nationality"]),
      ...(canonical.birthplace ? [] : ["birthplace"]),
    ],
    evidenceUrls: candidate?.evidenceUrls ?? [],
    revision: candidate?.revision ?? null,
    explanation,
  };
}

export function decidePlayerIdentity(input: {
  canonical: PlayerCanonical;
  candidates: PlayerCandidate[];
  policy: PlayerTypePolicy;
  qidOwners?: Record<string, string>;
}): PlayerDecision {
  if (input.candidates.length === 0) return record(input.canonical, "not_found", null, null, "No Wikidata candidate was returned.");
  const owners = input.qidOwners ?? {};
  const available = input.candidates.filter((candidate) => {
    const owner = owners[candidate.qid];
    return owner === undefined || owner === input.canonical.entityId;
  });
  if (available.length === 0) return record(input.canonical, "conflicting", null, input.candidates[0] ?? null, "The proposed QID is already mapped to another canonical entity.", ["qid_owner"]);
  const people = available.filter((candidate) => typed(candidate, input.policy));
  const dob = fullDate(input.canonical.dateOfBirth);
  const contradictory = people.filter((candidate) => dob && candidate.birthPrecision === "day" && candidate.dateOfBirth && candidate.dateOfBirth !== dob);
  const clean = people.filter((candidate) => !(dob && candidate.birthPrecision === "day" && candidate.dateOfBirth && candidate.dateOfBirth !== dob));
  if (input.canonical.existingWikidataId) {
    const existing = clean.find((candidate) => candidate.qid === input.canonical.existingWikidataId);
    if (existing && nameOk(input.canonical, existing)) return record(input.canonical, "verified_exact", "existing_qid", existing, "The stored Wikidata QID matches one compatible football player.");
    return record(input.canonical, "conflicting", null, people[0] ?? null, "The stored Wikidata QID does not match a compatible player.", ["existing_qid"]);
  }
  const providerMatches = clean.filter((candidate) => input.canonical.providerIds.some((provider) => provider.propertyId
    && candidate.providerValues.some((value) => value.propertyId === provider.propertyId && value.value === provider.externalId)));
  if (providerMatches.length === 1 && nameOk(input.canonical, providerMatches[0]!)) {
    return record(input.canonical, "verified_exact", "provider_identifier", providerMatches[0]!, "One candidate carries the verified provider identifier.");
  }
  if (providerMatches.length > 1) return record(input.canonical, "ambiguous", null, null, "More than one candidate carries the provider identifier.");
  if (contradictory.length > 0 && clean.length === 0) {
    return record(input.canonical, "conflicting", null, contradictory[0] ?? null, "The candidate birth date contradicts the canonical date.", ["date_of_birth"]);
  }
  const named = clean.filter((candidate) => nameOk(input.canonical, candidate)
    && dob
    && candidate.birthPrecision === "day"
    && candidate.dateOfBirth === dob);
  const corroborated = named.filter((candidate) => nationalityOverlap(input.canonical, candidate)
    || sameText(input.canonical.birthplace, candidate.birthplace)
    || clubOverlap(input.canonical, candidate));
  if (corroborated.length > 1) return record(input.canonical, "ambiguous", null, null, "More than one football player satisfies the name, birth date, and corroboration checks.");
  if (corroborated.length === 1) return record(input.canonical, "verified_composite", "name_dob_corroboration", corroborated[0]!, "Name, exact birth date, and one independent attribute identify one player.");
  return record(input.canonical, "insufficient_evidence", null, named[0] ?? clean[0] ?? null, "Name, club, nationality, or birth year alone does not identify the player.");
}

export function subjectIdentifiesPlayer(playerName: string, text: string | null) {
  const tokens = normalizeIdentityText(playerName).split(" ").filter((token) => token.length > 2);
  const haystack = normalizeIdentityText(text);
  if (tokens.length < 2 || !haystack) return false;
  return tokens.every((token) => haystack.includes(token));
}

export function classifyPlayerPhotograph(input: { title: string | null; description: string | null; playerName: string }) {
  const text = `${input.title ?? ""} ${input.description ?? ""}`;
  if (/team photo|squad|group photo|crest|flag of|logo/i.test(text)) return "not_an_individual_portrait" as const;
  if (!subjectIdentifiesPlayer(input.playerName, text)) return "subject_unresolved" as const;
  return "individual_portrait" as const;
}

export function planPlayerMapping(input: {
  decision: PlayerDecision;
  existing: Array<{ providerCode: string; entityKind: string; externalId: string; canonicalEntityId: string }>;
}) {
  if (input.decision.status !== "verified_exact" && input.decision.status !== "verified_composite") return { action: "skip" as const, reason: input.decision.status };
  if (!input.decision.proposedQid) return { action: "skip" as const, reason: "missing_qid" };
  const rows = input.existing.filter((row) => row.providerCode === "wikidata" && row.entityKind === "player");
  const same = rows.find((row) => row.externalId === input.decision.proposedQid);
  if (same && same.canonicalEntityId === input.decision.entityId) return { action: "replay" as const, reason: "mapping_exists" };
  if (same) return { action: "reject" as const, reason: "qid_mapped_elsewhere" };
  if (rows.some((row) => row.canonicalEntityId === input.decision.entityId)) return { action: "reject" as const, reason: "existing_wikidata_mapping" };
  return { action: "insert" as const, reason: "additive_wikidata_mapping" };
}

export function reconcilePlayerUpload(input: { uploaded: boolean; persisted: boolean; key: string; hash: string }) {
  if (input.uploaded && !input.persisted) {
    return { status: "unassociated" as const, deleteObject: false, key: input.key, hash: input.hash };
  }
  if (input.uploaded && input.persisted) {
    return { status: "associated" as const, deleteObject: false, key: input.key, hash: input.hash };
  }
  return { status: "not_uploaded" as const, deleteObject: false, key: input.key, hash: input.hash };
}
