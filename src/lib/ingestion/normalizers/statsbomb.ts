import type {
  CanonicalLineup,
  CanonicalMatch,
  CanonicalMatchEvent,
  CanonicalPlayer,
} from "@/lib/ingestion/contracts";
import { buildEventKey, nullIfUnknownZero, toUtcIso } from "./shared";

type LooseRecord = Record<string, unknown>;

function pickString(value: unknown): string | null {
  return typeof value === "string" ? value : value != null ? String(value) : null;
}

function pickRecord(value: unknown): LooseRecord | null {
  return value && typeof value === "object" ? (value as LooseRecord) : null;
}

export function normalizeStatsBombMatch(raw: LooseRecord): Partial<CanonicalMatch> {
  const homeTeam = pickRecord(raw.home_team);
  const awayTeam = pickRecord(raw.away_team);
  const competition = pickRecord(raw.competition);
  const season = pickRecord(raw.season);

  return {
    providerCode: "statsbomb",
    externalId: pickString(raw.match_id),
    kickoffAt: toUtcIso(pickString(raw.match_date) ?? undefined),
    status: "finished",
    homeTeamExternalId: pickString(homeTeam?.home_team_id ?? raw.home_team_id),
    awayTeamExternalId: pickString(awayTeam?.away_team_id ?? raw.away_team_id),
    competitionSeasonExternalId: pickString(competition?.competition_id),
    seasonLabel: pickString(season?.season_name),
    homeScoreFt: nullIfUnknownZero(raw.home_score),
    awayScoreFt: nullIfUnknownZero(raw.away_score),
  };
}

export function normalizeStatsBombPlayer(raw: LooseRecord): Partial<CanonicalPlayer> {
  return {
    providerCode: "statsbomb",
    externalId: pickString(raw.player_id),
    displayName: pickString(raw.player_name) ?? "Unknown player",
    fullName: pickString(raw.player_name) ?? "Unknown player",
    primaryPositionCode: pickString(raw.player_position),
  };
}

export function normalizeStatsBombEvent(
  raw: LooseRecord,
  matchExternalId: string,
  sequence: number,
): Partial<CanonicalMatchEvent> {
  const eventTypeNode = pickRecord(raw.type);
  const team = pickRecord(raw.team);
  const player = pickRecord(raw.player);
  const pass = pickRecord(raw.pass);
  const recipient = pickRecord(pass?.recipient);
  const shot = pickRecord(raw.shot);
  const outcome = pickRecord(shot?.outcome);
  const minute = nullIfUnknownZero(raw.minute);
  const extraMinute = nullIfUnknownZero(raw.extra_minute);
  const eventType = pickString(eventTypeNode?.name) ?? pickString(raw.type) ?? "event";
  const stableId = pickString(raw.id);

  return {
    providerCode: "statsbomb",
    matchExternalId,
    sequence,
    eventType,
    minute,
    extraMinute,
    period: pickString(raw.period),
    teamExternalId: pickString(team?.id),
    playerExternalId: pickString(player?.id),
    secondaryPlayerExternalId: pickString(recipient?.id),
    eventKey: buildEventKey({
      provider: "statsbomb",
      stableId,
      eventType,
      minute,
      extraMinute,
      teamId: pickString(team?.id),
      playerId: pickString(player?.id),
      subtype: pickString(outcome?.name),
    }),
    payload: raw as Record<string, unknown>,
  };
}

export function normalizeStatsBombLineup(
  raw: LooseRecord,
  matchExternalId: string,
): Partial<CanonicalLineup> {
  const lineup = Array.isArray(raw.lineup) ? raw.lineup : [];
  return {
    providerCode: "statsbomb",
    matchExternalId,
    teamExternalId: pickString(raw.team_id),
    formation: pickString(raw.formation),
    isConfirmed: true,
    players: lineup.map((entry: LooseRecord) => {
      const position = pickRecord(entry.position);
      return {
        playerExternalId: pickString(entry.player_id) ?? "",
        isStarter: true,
        shirtNumber: nullIfUnknownZero(entry.jersey_number),
        positionCode: pickString(position?.name ?? entry.position),
      };
    }),
  };
}