import type { EntityKind, ProviderCode } from "@/types/canonical";
import {
  DEFAULT_MATCH_KICKOFF_WINDOW_MINUTES,
  scoreClubCandidate,
  scoreMatchCandidate,
  scorePlayerCandidate,
  type ClubCandidateRecord,
  type MatchCandidateRecord,
  type PlayerCandidateRecord,
} from "./candidate-matcher";
import { normalizeCountryCode, normalizeName } from "./normalizers/shared";
import type {
  MatchEvidence,
  PlayerMatchEvidence,
  ResolutionOutcome,
} from "./types";

export const STRONG_CANDIDATE_SCORE = 0.9;
export const AMBIGUITY_MARGIN = 0.05;

export interface EntityCandidate {
  canonicalId: string;
  score: number;
  evidence?: Record<string, unknown>;
}

export interface ResolutionConflict {
  kind: "external_id_remap" | "ambiguous" | "insufficient";
  message: string;
  details?: Record<string, unknown>;
}

export interface ResolutionResult {
  outcome: ResolutionOutcome;
  canonicalId?: string;
  candidates?: EntityCandidate[];
  evidence?: Record<string, unknown>;
  conflict?: ResolutionConflict;
}

export interface ExternalIdLink {
  providerCode: ProviderCode;
  externalId: string;
  canonicalEntityId: string;
  confidence?: string | null;
}

export interface EntityResolverDeps {
  findByExternalId: (args: {
    entityKind: EntityKind;
    providerCode: ProviderCode;
    externalId: string;
  }) => Promise<string | null>;
  listExternalIds: (args: {
    entityKind: EntityKind;
    canonicalEntityId: string;
  }) => Promise<ExternalIdLink[]>;
  findCandidates: (args: {
    entityKind: EntityKind;
    hints: Record<string, unknown>;
    limit: number;
  }) => Promise<EntityCandidate[]>;
}

export interface ResolveEntityInput {
  entityKind: EntityKind;
  providerCode: ProviderCode;
  externalId?: string;
  wikidataExternalId?: string;
  record: Record<string, unknown>;
  playerEvidence?: PlayerMatchEvidence;
  matchEvidence?: MatchEvidence;
  candidateLimit?: number;
  matchKickoffWindowMinutes?: number;
}

function pickStrongPlayerEvidence(
  record: Record<string, unknown>,
  override?: PlayerMatchEvidence,
): PlayerMatchEvidence | null {
  const evidence = override ?? {
    fullName: typeof record.fullName === "string" ? record.fullName : undefined,
    displayName: typeof record.displayName === "string" ? record.displayName : undefined,
    dateOfBirth: typeof record.dateOfBirth === "string" ? record.dateOfBirth : undefined,
    nationalityIso2:
      typeof record.nationalityIso2 === "string"
        ? record.nationalityIso2
        : Array.isArray(record.nationalityIso2) && record.nationalityIso2[0]
          ? String(record.nationalityIso2[0])
          : undefined,
  };
  if (!evidence.dateOfBirth?.trim()) return null;
  const name = evidence.fullName ?? evidence.displayName;
  if (!name?.trim()) return null;
  return evidence;
}

function pickStrongClubHints(record: Record<string, unknown>): Record<string, unknown> | null {
  const name = typeof record.name === "string" ? record.name : null;
  const teamKind = typeof record.teamKind === "string" ? record.teamKind : "club";
  const countryIso2 = normalizeCountryCode(
    typeof record.countryIso2 === "string" ? record.countryIso2 : null,
  );
  if (!name?.trim() || !countryIso2) return null;
  return { name, teamKind, countryIso2 };
}

function rankCandidates(
  entityKind: EntityKind,
  record: Record<string, unknown>,
  raw: EntityCandidate[],
  opts: ResolveEntityInput,
): EntityCandidate[] {
  if (entityKind === "player") {
    const evidence = pickStrongPlayerEvidence(record, opts.playerEvidence);
    if (!evidence) return [];
    return raw
      .map((c) => {
        const scored = scorePlayerCandidate(evidence, c as unknown as PlayerCandidateRecord);
        return { ...c, score: scored };
      })
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  if (entityKind === "club" || entityKind === "national_team") {
    const hints = pickStrongClubHints(record);
    if (!hints) return [];
    return raw
      .map((c) => {
        const scored = scoreClubCandidate(
          {
            name: String(hints.name),
            countryIso2: String(hints.countryIso2),
            teamKind: entityKind === "national_team" ? "national" : String(hints.teamKind),
          },
          c as unknown as ClubCandidateRecord,
        );
        return { ...c, score: scored };
      })
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  if (entityKind === "match") {
    const seasonId =
      typeof record.competitionSeasonId === "string" ? record.competitionSeasonId : null;
    const homeId = typeof record.homeTeamId === "string" ? record.homeTeamId : null;
    const awayId = typeof record.awayTeamId === "string" ? record.awayTeamId : null;
    const kickoff = typeof record.kickoffAt === "string" ? record.kickoffAt : null;
    if (!seasonId || !homeId || !awayId || !kickoff) return [];

    return raw
      .map((c) => {
        const scored = scoreMatchCandidate(
          {
            competitionSeasonId: seasonId,
            homeTeamId: homeId,
            awayTeamId: awayId,
            kickoffAt: kickoff,
            windowMinutes: opts.matchKickoffWindowMinutes ?? DEFAULT_MATCH_KICKOFF_WINDOW_MINUTES,
          },
          c as unknown as MatchCandidateRecord,
        );
        return { ...c, score: scored };
      })
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  return [...raw].sort((a, b) => b.score - a.score);
}

function ambiguousTopCandidates(candidates: EntityCandidate[]): EntityCandidate[] {
  return candidates.filter(
    (c) => c.score >= STRONG_CANDIDATE_SCORE - AMBIGUITY_MARGIN,
  );
}

export async function resolveEntity(
  deps: EntityResolverDeps,
  input: ResolveEntityInput,
): Promise<ResolutionResult> {
  const limit = input.candidateLimit ?? 25;

  if (input.externalId) {
    const canonicalId = await deps.findByExternalId({
      entityKind: input.entityKind,
      providerCode: input.providerCode,
      externalId: input.externalId,
    });
    if (canonicalId) {
      return {
        outcome: "exact_external_id",
        canonicalId,
        evidence: { externalId: input.externalId, providerCode: input.providerCode },
      };
    }
  }

  const wikidataId = input.wikidataExternalId;
  if (wikidataId) {
    const viaWikidata = await deps.findByExternalId({
      entityKind: input.entityKind,
      providerCode: "wikidata",
      externalId: wikidataId,
    });
    if (viaWikidata) {
      const links = await deps.listExternalIds({
        entityKind: input.entityKind,
        canonicalEntityId: viaWikidata,
      });
      const hasIncoming =
        input.externalId &&
        links.some(
          (l) =>
            l.providerCode === input.providerCode && l.externalId === input.externalId,
        );
      if (!hasIncoming && input.externalId) {
        return {
          outcome: "conflicting_mapping",
          canonicalId: viaWikidata,
          conflict: {
            kind: "external_id_remap",
            message: "Wikidata link resolves to a canonical entity without this provider external id",
            details: { wikidataId, providerCode: input.providerCode, externalId: input.externalId },
          },
        };
      }
      return {
        outcome: "cross_provider",
        canonicalId: viaWikidata,
        evidence: { wikidataId, linkedProviders: links.map((l) => l.providerCode) },
      };
    }
  }

  if (input.entityKind === "player") {
    const evidence = pickStrongPlayerEvidence(input.record, input.playerEvidence);
    if (evidence) {
      const hints = {
        dateOfBirth: evidence.dateOfBirth,
        nameNormalized: normalizeName(evidence.fullName ?? evidence.displayName),
        nationalityIso2: evidence.nationalityIso2,
      };
      const raw = await deps.findCandidates({ entityKind: input.entityKind, hints, limit });
      const ranked = rankCandidates(input.entityKind, input.record, raw, input);
      const top = ranked[0];
      if (top && top.score >= STRONG_CANDIDATE_SCORE) {
        const ambiguous = ambiguousTopCandidates(ranked);
        if (ambiguous.length > 1) {
          return {
            outcome: "ambiguous",
            candidates: ranked,
            evidence: hints,
            conflict: {
              kind: "ambiguous",
              message: "Multiple high-confidence player candidates",
            },
          };
        }
        return {
          outcome: "strong_identity",
          canonicalId: top.canonicalId,
          candidates: ranked,
          evidence: hints,
        };
      }
    } else if (
      (input.record.fullName || input.record.displayName) &&
      !input.record.dateOfBirth
    ) {
      return {
        outcome: "insufficient",
        conflict: {
          kind: "insufficient",
          message: "Player resolution requires date of birth; name-only matching is rejected",
        },
      };
    }
  }

  if (input.entityKind === "club" || input.entityKind === "national_team") {
    const hints = pickStrongClubHints(input.record);
    if (hints) {
      const raw = await deps.findCandidates({ entityKind: input.entityKind, hints, limit });
      const ranked = rankCandidates(input.entityKind, input.record, raw, input);
      const top = ranked[0];
      if (top && top.score >= STRONG_CANDIDATE_SCORE) {
        const ambiguous = ambiguousTopCandidates(ranked);
        if (ambiguous.length > 1) {
          return {
            outcome: "ambiguous",
            candidates: ranked,
            evidence: hints,
          };
        }
        return {
          outcome: "strong_identity",
          canonicalId: top.canonicalId,
          candidates: ranked,
          evidence: hints,
        };
      }
    }
  }

  const genericHints: Record<string, unknown> = { ...input.record };
  const raw = await deps.findCandidates({
    entityKind: input.entityKind,
    hints: genericHints,
    limit,
  });
  const ranked = rankCandidates(input.entityKind, input.record, raw, input);

  if (ranked.length === 0) {
    return { outcome: "new_entity", evidence: genericHints };
  }

  const strong = ambiguousTopCandidates(ranked);
  if (strong.length > 1) {
    return {
      outcome: "ambiguous",
      candidates: ranked,
      evidence: genericHints,
    };
  }

  const top = ranked[0];
  if (top && top.score >= STRONG_CANDIDATE_SCORE) {
    return {
      outcome: "strong_identity",
      canonicalId: top.canonicalId,
      candidates: ranked,
      evidence: genericHints,
    };
  }

  return {
    outcome: "ambiguous",
    candidates: ranked,
    evidence: genericHints,
  };
}