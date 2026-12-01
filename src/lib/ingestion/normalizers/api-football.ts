import type {
  CanonicalCompetition,
  CanonicalCompetitionSeason,
  CanonicalCountry,
  CanonicalMatch,
  CanonicalMatchEvent,
  CanonicalPlayer,
  CanonicalStadium,
  CanonicalTeam,
} from "@/lib/ingestion/contracts";
import {
  buildEventKey,
  normalizeCountryCode,
  normalizeMatchStatus,
  nullIfEmpty,
  nullIfUnknownZero,
  parseSeasonLabel,
  toUtcIso,
} from "./shared";

type LooseRecord = Record<string, unknown>;

function pickRecord(value: unknown): LooseRecord | null {
  return value && typeof value === "object" ? (value as LooseRecord) : null;
}

function pickString(value: unknown): string | null {
  return typeof value === "string" ? value : value != null ? String(value) : null;
}

export function normalizeApiFootballCountry(raw: LooseRecord): Partial<CanonicalCountry> {
  const name = nullIfEmpty(pickString(raw.name ?? raw.country));
  const code = normalizeCountryCode(pickString(raw.code ?? raw.iso2));
  return {
    providerCode: "api_football",
    externalId: pickString(raw.code ?? raw.name ?? raw.id) ?? undefined,
    iso2: code ?? undefined,
    name: name ?? "Unknown country",
  };
}

export function normalizeApiFootballVenue(raw: LooseRecord): Partial<CanonicalStadium> {
  const venue = pickRecord(raw.venue) ?? raw;
  return {
    providerCode: "api_football",
    externalId: pickString(venue.id),
    name: pickString(venue.name) ?? "Unknown stadium",
    city: pickString(venue.city),
    capacity: nullIfUnknownZero(venue.capacity),
    countryIso2: normalizeCountryCode(pickString(venue.country ?? raw.country)),
  };
}

export function normalizeApiFootballSeason(
  raw: LooseRecord,
  competitionExternalId?: string | null,
): Partial<CanonicalCompetitionSeason> {
  const year = nullIfUnknownZero(raw.year ?? raw.season);
  const parsed =
    parseSeasonLabel(pickString(raw.season ?? raw.label) ?? (year != null ? String(year) : null)) ??
    (year != null ? { startYear: year, endYear: year + 1, label: `${year}/${String(year + 1).slice(-2)}` } : null);
  return {
    providerCode: "api_football",
    externalId:
      competitionExternalId && parsed
        ? `${competitionExternalId}:${parsed.startYear}`
        : pickString(raw.id) ?? (parsed ? String(parsed.startYear) : undefined),
    competitionExternalId: competitionExternalId ?? pickString(raw.league_id),
    seasonLabel: parsed?.label,
    startDate: pickString(raw.start),
    endDate: pickString(raw.end),
    isCurrent: Boolean(raw.current),
  };
}

export function normalizeApiFootballPlayer(raw: LooseRecord): Partial<CanonicalPlayer> {
  const player = pickRecord(raw.player) ?? raw;
  const birth = pickRecord(player.birth);
  const nationality = normalizeCountryCode(pickString(player.nationality));
  return {
    providerCode: "api_football",
    externalId: pickString(player.id),
    displayName: pickString(player.name) ?? "Unknown player",
    fullName: pickString(player.name) ?? "Unknown player",
    dateOfBirth: pickString(birth?.date ?? player.birth),
    nationalityIso2: nationality ? [nationality] : undefined,
    heightCm: nullIfUnknownZero(player.height),
    weightKg: nullIfUnknownZero(player.weight),
    primaryPositionCode: pickString(player.position),
  };
}

export function normalizeApiFootballTeam(raw: LooseRecord): Partial<CanonicalTeam> {
  const team = pickRecord(raw.team) ?? raw;
  const national = Boolean(raw.national ?? team.national);
  return {
    providerCode: "api_football",
    externalId: pickString(team.id),
    teamKind: national ? "national" : "club",
    name: pickString(team.name) ?? "Unknown team",
    shortName: pickString(team.code),
    countryIso2: normalizeCountryCode(pickString(team.country)),
  };
}

export function normalizeApiFootballLeague(raw: LooseRecord): Partial<CanonicalCompetition> {
  const league = pickRecord(raw.league) ?? raw;
  return {
    providerCode: "api_football",
    externalId: pickString(league.id),
    name: pickString(league.name) ?? "Unknown competition",
    shortName: pickString(league.name),
    competitionType: pickString(league.type)?.toLowerCase() === "cup" ? "cup" : "league",
    countryIso2: normalizeCountryCode(pickString(league.country)),
  };
}

export function normalizeApiFootballFixture(raw: LooseRecord): Partial<CanonicalMatch> {
  const fixture = pickRecord(raw.fixture) ?? raw;
  const league = pickRecord(raw.league);
  const teams = pickRecord(raw.teams);
  const goals = pickRecord(raw.goals);
  const score = pickRecord(raw.score);
  const fulltime = pickRecord(score?.fulltime);
  const halftime = pickRecord(score?.halftime);
  const fixtureStatus = pickRecord(fixture.status);
  const home = pickRecord(teams?.home);
  const away = pickRecord(teams?.away);

  return {
    providerCode: "api_football",
    externalId: pickString(fixture.id),
    competitionSeasonExternalId: league ? pickString(league.id) : null,
    seasonLabel: pickString(league?.season),
    homeTeamExternalId: pickString(home?.id),
    awayTeamExternalId: pickString(away?.id),
    kickoffAt: toUtcIso(pickString(fixture.date) ?? undefined),
    status:
      normalizeMatchStatus(pickString(fixtureStatus?.short ?? fixtureStatus?.long)) ?? "scheduled",
    roundName: pickString(league?.round),
    homeScoreFt: nullIfUnknownZero(goals?.home ?? fulltime?.home),
    awayScoreFt: nullIfUnknownZero(goals?.away ?? fulltime?.away),
    homeScoreHt: nullIfUnknownZero(halftime?.home),
    awayScoreHt: nullIfUnknownZero(halftime?.away),
  };
}

export function normalizeApiFootballEvent(
  raw: LooseRecord,
  matchExternalId: string,
): Partial<CanonicalMatchEvent> {
  const team = pickRecord(raw.team);
  const player = pickRecord(raw.player);
  const assist = pickRecord(raw.assist);
  const time = pickRecord(raw.time);
  const minute = nullIfUnknownZero(time?.elapsed);
  const extraMinute = nullIfUnknownZero(time?.extra);
  const eventType = pickString(raw.type) ?? "event";
  const stableId = pickString(raw.id);

  return {
    providerCode: "api_football",
    matchExternalId,
    eventKey: buildEventKey({
      provider: "api_football",
      stableId,
      eventType,
      minute,
      extraMinute,
      teamId: pickString(team?.id),
      playerId: pickString(player?.id),
      subtype: pickString(raw.detail),
    }),
    sequence: nullIfUnknownZero(raw.sequence) ?? minute ?? 0,
    eventType,
    minute,
    extraMinute,
    teamExternalId: pickString(team?.id),
    playerExternalId: pickString(player?.id),
    secondaryPlayerExternalId: pickString(assist?.id),
    payload: {
      detail: raw.detail ?? null,
      comments: raw.comments ?? null,
    },
  };
}