import { normalizeCountryCode, normalizeName, toUtcIso } from "./normalizers/shared";
import type { MatchEvidence, PlayerMatchEvidence } from "./types";

export const DEFAULT_MATCH_KICKOFF_WINDOW_MINUTES = 36 * 60;

export interface PlayerCandidateRecord {
  canonicalId: string;
  fullName?: string | null;
  displayName?: string | null;
  dateOfBirth?: string | null;
  nationalityIso2?: string[] | null;
}

export interface ClubCandidateRecord {
  canonicalId: string;
  name?: string | null;
  shortName?: string | null;
  countryIso2?: string | null;
  teamKind?: string | null;
}

export interface MatchCandidateRecord {
  canonicalId: string;
  competitionSeasonId?: string | null;
  homeTeamId?: string | null;
  awayTeamId?: string | null;
  kickoffAt?: string | null;
}

export interface MatchScoreInput {
  competitionSeasonId: string;
  homeTeamId: string;
  awayTeamId: string;
  kickoffAt: string;
  windowMinutes?: number;
}

function nameMatchScore(a: string | null | undefined, b: string | null | undefined): number {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.85;
  return 0;
}

function nationalityOverlap(
  a: string[] | null | undefined,
  b: string[] | null | undefined,
): number {
  if (!a?.length || !b?.length) return 0;
  const setB = new Set(b.map((c) => c.toUpperCase()));
  const overlap = a.filter((c) => setB.has(c.toUpperCase())).length;
  return overlap > 0 ? 0.15 : 0;
}

function kickoffWithinWindow(
  aIso: string,
  bIso: string,
  windowMinutes: number,
): boolean {
  const a = Date.parse(aIso);
  const b = Date.parse(bIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  const diffMs = Math.abs(a - b);
  return diffMs <= windowMinutes * 60 * 1000;
}

/** Score 0–1 for player identity match (never name-only). */
export function scorePlayerCandidate(
  evidence: PlayerMatchEvidence,
  candidate: PlayerCandidateRecord,
): number {
  const dob = evidence.dateOfBirth?.trim();
  const candDob = candidate.dateOfBirth?.trim();
  if (!dob || !candDob || dob !== candDob) return 0;

  const nameScore = Math.max(
    nameMatchScore(evidence.fullName, candidate.fullName),
    nameMatchScore(evidence.displayName, candidate.displayName),
    nameMatchScore(evidence.fullName, candidate.displayName),
    nameMatchScore(evidence.displayName, candidate.fullName),
  );
  if (nameScore <= 0) return 0;

  let score = 0.7 * nameScore + 0.3;
  score += nationalityOverlap(
    evidence.nationalityIso2 ? [evidence.nationalityIso2] : undefined,
    candidate.nationalityIso2,
  );
  return Math.min(1, score);
}

/** Score 0–1 for club / national team identity. */
export function scoreClubCandidate(
  input: {
    name: string;
    countryIso2?: string | null;
    teamKind: string;
  },
  candidate: ClubCandidateRecord,
): number {
  const country = normalizeCountryCode(input.countryIso2);
  const candCountry = normalizeCountryCode(candidate.countryIso2);
  if (!country || !candCountry || country !== candCountry) return 0;
  if (input.teamKind && candidate.teamKind && input.teamKind !== candidate.teamKind) return 0;

  const nameScore = Math.max(
    nameMatchScore(input.name, candidate.name),
    nameMatchScore(input.name, candidate.shortName),
  );
  if (nameScore <= 0) return 0;

  return Math.min(1, 0.75 * nameScore + 0.25);
}

/** Soft match: same season, home/away teams, kickoff within reschedule window. */
export function scoreMatchCandidate(input: MatchScoreInput, candidate: MatchCandidateRecord): number {
  const window = input.windowMinutes ?? DEFAULT_MATCH_KICKOFF_WINDOW_MINUTES;

  if (!candidate.competitionSeasonId || candidate.competitionSeasonId !== input.competitionSeasonId) {
    return 0;
  }
  if (!candidate.homeTeamId || candidate.homeTeamId !== input.homeTeamId) return 0;
  if (!candidate.awayTeamId || candidate.awayTeamId !== input.awayTeamId) return 0;

  const kickoff = toUtcIso(input.kickoffAt);
  const candKickoff = toUtcIso(candidate.kickoffAt ?? undefined);
  if (!kickoff || !candKickoff) return 0.5;
  if (!kickoffWithinWindow(kickoff, candKickoff, window)) return 0;

  return 1;
}

export function buildMatchEvidenceFromRecord(
  record: Record<string, unknown>,
): MatchEvidence {
  return {
    providerMatchId: typeof record.externalId === "string" ? record.externalId : undefined,
    competitionSeasonExternalId:
      typeof record.competitionSeasonExternalId === "string"
        ? record.competitionSeasonExternalId
        : undefined,
    seasonLabel: typeof record.seasonLabel === "string" ? record.seasonLabel : undefined,
    kickoffAt: typeof record.kickoffAt === "string" ? record.kickoffAt : undefined,
    homeTeamExternalId:
      typeof record.homeTeamExternalId === "string" ? record.homeTeamExternalId : undefined,
    awayTeamExternalId:
      typeof record.awayTeamExternalId === "string" ? record.awayTeamExternalId : undefined,
    roundName: typeof record.roundName === "string" ? record.roundName : undefined,
  };
}