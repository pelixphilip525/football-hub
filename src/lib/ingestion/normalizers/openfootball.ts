import type { CanonicalCompetition, CanonicalMatch, CanonicalTeam } from "@/lib/ingestion/contracts";
import { nullIfUnknownZero, parseSeasonLabel, toUtcIso } from "./shared";

type LooseRecord = Record<string, unknown>;

function pickString(value: unknown): string | null {
  return typeof value === "string" ? value : value != null ? String(value) : null;
}

export function normalizeOpenFootballLeagueMeta(
  code: string,
  seasonLabel: string,
  raw?: LooseRecord,
): Partial<CanonicalCompetition> {
  return {
    providerCode: "openfootball",
    externalId: code,
    name: pickString(raw?.name) ?? code,
    shortName: code,
    competitionType: "league",
  };
}

export function normalizeOpenFootballTeam(name: string, code?: string): Partial<CanonicalTeam> {
  return {
    providerCode: "openfootball",
    externalId: code ?? name,
    teamKind: "club",
    name,
    shortName: code ?? null,
  };
}

export function normalizeOpenFootballFixture(raw: LooseRecord, seasonLabel: string): Partial<CanonicalMatch> {
  const season = parseSeasonLabel(seasonLabel);
  return {
    providerCode: "openfootball",
    externalId: pickString(raw.id) ?? `${pickString(raw.date)}-${pickString(raw.team1)}-${pickString(raw.team2)}`,
    seasonLabel: season?.label ?? seasonLabel,
    homeTeamExternalId: pickString(raw.team1) ?? pickString(raw.home),
    awayTeamExternalId: pickString(raw.team2) ?? pickString(raw.away),
    kickoffAt: toUtcIso(pickString(raw.date) ?? pickString(raw.kickoff) ?? undefined),
    status: pickString(raw.played) === "true" || raw.ft1 != null ? "finished" : "scheduled",
    roundName: pickString(raw.round),
    homeScoreFt: nullIfUnknownZero(raw.ft1 ?? raw.score1),
    awayScoreFt: nullIfUnknownZero(raw.ft2 ?? raw.score2),
    homeScoreHt: nullIfUnknownZero(raw.ht1),
    awayScoreHt: nullIfUnknownZero(raw.ht2),
  };
}