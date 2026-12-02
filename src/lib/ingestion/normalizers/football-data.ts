import type {
  CanonicalCompetition,
  CanonicalMatch,
  CanonicalPlayer,
  CanonicalStandings,
  CanonicalTeam,
} from "@/lib/ingestion/contracts";
import {
  normalizeMatchStatus,
  nullIfUnknownZero,
  parseSeasonLabel,
  toUtcIso,
} from "./shared";

type LooseRecord = Record<string, unknown>;

function pickString(value: unknown): string | null {
  return typeof value === "string" ? value : value != null ? String(value) : null;
}

export function normalizeFootballDataCompetition(raw: LooseRecord): Partial<CanonicalCompetition> {
  const area = raw.area as LooseRecord | undefined;
  return {
    providerCode: "football_data",
    externalId: pickString(raw.id ?? raw.code),
    name: pickString(raw.name) ?? "Unknown competition",
    shortName: pickString(raw.code),
    competitionType: pickString(raw.type)?.toLowerCase() === "cup" ? "cup" : "league",
    countryIso2: pickString(area?.code ?? area?.iso2)?.slice(0, 2).toUpperCase() ?? null,
  };
}

export function normalizeFootballDataTeam(raw: LooseRecord): Partial<CanonicalTeam> {
  return {
    providerCode: "football_data",
    externalId: pickString(raw.id),
    teamKind: pickString(raw.type) === "NATIONAL" ? "national" : "club",
    name: pickString(raw.name) ?? pickString(raw.shortName) ?? "Unknown team",
    shortName: pickString(raw.tla ?? raw.shortName),
    websiteUrl: pickString(raw.website),
    // FD exposes address, not a reliable city field — leave city unset.
  };
}

export function normalizeFootballDataMatch(raw: LooseRecord): Partial<CanonicalMatch> {
  const seasonNode = raw.season as LooseRecord | undefined;
  const homeTeam = raw.homeTeam as LooseRecord | undefined;
  const awayTeam = raw.awayTeam as LooseRecord | undefined;
  const competition = raw.competition as LooseRecord | undefined;
  const score = raw.score as LooseRecord | undefined;
  const fullTime = score?.fullTime as LooseRecord | undefined;
  const halfTime = score?.halfTime as LooseRecord | undefined;
  const season = parseSeasonLabel(
    pickString(seasonNode?.startDate)?.slice(0, 4) ?? pickString(seasonNode),
  );
  return {
    providerCode: "football_data",
    externalId: pickString(raw.id),
    competitionSeasonExternalId: pickString(competition?.id),
    seasonLabel: season?.label ?? null,
    homeTeamExternalId: pickString(homeTeam?.id),
    awayTeamExternalId: pickString(awayTeam?.id),
    kickoffAt: toUtcIso(pickString(raw.utcDate) ?? undefined),
    status: normalizeMatchStatus(pickString(raw.status)) ?? "scheduled",
    matchday: nullIfUnknownZero(raw.matchday),
    homeScoreFt: nullIfUnknownZero(fullTime?.home),
    awayScoreFt: nullIfUnknownZero(fullTime?.away),
    homeScoreHt: nullIfUnknownZero(halfTime?.home),
    awayScoreHt: nullIfUnknownZero(halfTime?.away),
  };
}

export function normalizeFootballDataPlayer(raw: LooseRecord): Partial<CanonicalPlayer> {
  const nationality = raw.nationality as string | undefined;
  return {
    providerCode: "football_data",
    externalId: pickString(raw.id),
    displayName: pickString(raw.name) ?? "Unknown player",
    fullName: pickString(raw.name) ?? "Unknown player",
    dateOfBirth: pickString(raw.dateOfBirth),
    nationalityIso2: nationality ? [nationality.slice(0, 2).toUpperCase()] : undefined,
    primaryPositionCode: pickString(raw.position),
  };
}

export function normalizeFootballDataStandings(raw: LooseRecord): Partial<CanonicalStandings> {
  const standings = Array.isArray(raw.standings) ? (raw.standings as LooseRecord[]) : [];
  const competition = raw.competition as LooseRecord | undefined;
  const table = standings.flatMap((group) =>
    Array.isArray(group.table) ? (group.table as LooseRecord[]) : [],
  );
  const firstGroup = standings[0];

  return {
    providerCode: "football_data",
    competitionSeasonExternalId: pickString(competition?.id),
    scope: pickString(firstGroup?.type) ?? "overall",
    rows: table.map((row: LooseRecord) => {
      const team = row.team as LooseRecord | undefined;
      return {
      teamExternalId: pickString(team?.id),
      rank: nullIfUnknownZero(row.position),
      played: nullIfUnknownZero(row.playedGames),
      won: nullIfUnknownZero(row.won),
      drawn: nullIfUnknownZero(row.draw),
      lost: nullIfUnknownZero(row.lost),
      goalsFor: nullIfUnknownZero(row.goalsFor),
      goalsAgainst: nullIfUnknownZero(row.goalsAgainst),
      goalDifference: nullIfUnknownZero(row.goalDifference),
      points: nullIfUnknownZero(row.points),
      form: pickString(row.form),
    };
    }),
  };
}