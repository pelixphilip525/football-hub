import { and, asc, eq, gte, inArray, lt, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/lib/db/client";
import { competitions, competitionSeasons, teams } from "@/lib/db/schema/core";
import { matchScores, matches } from "@/lib/db/schema/matches";
import { userFavorites } from "@/lib/db/schema/app";
import { formatPair } from "@/lib/football/match-centre";
import { bucketDate, calendarRole, icsEligible, localTime, roleLabel, type CalendarRole } from "@/lib/football/calendar";
import { formatMatchKickoff } from "@/lib/football/kickoff-display";

export type CalendarMatch = {
  id: string;
  home: string;
  away: string;
  competition: string;
  status: string;
  role: CalendarRole;
  label: string;
  score: string | null;
  time: string | null;
  dateKey: string;
  exportable: boolean;
};

const home = alias(teams, "calendar_home");
const away = alias(teams, "calendar_away");

export async function loadCalendar(input: { start: Date; end: Date; days: string[]; timeZone: string; competition: string | null; teamId: string | null; favoriteTeamIds: string[] | null; now: Date }) {
  const db = getDb();
  const filters = [gte(matches.kickoffAt, input.start), lt(matches.kickoffAt, input.end)];
  if (input.competition) filters.push(eq(competitions.slug, input.competition));
  if (input.teamId) filters.push(or(eq(matches.homeTeamId, input.teamId), eq(matches.awayTeamId, input.teamId))!);
  if (input.favoriteTeamIds) {
    if (input.favoriteTeamIds.length === 0) return { matches: [], capped: false };
    filters.push(or(inArray(matches.homeTeamId, input.favoriteTeamIds), inArray(matches.awayTeamId, input.favoriteTeamIds))!);
  }
  const rows = await db.select({
    id: matches.id,
    status: matches.status,
    kickoffAt: matches.kickoffAt,
    precision: matches.kickoffPrecision,
    home: home.name,
    away: away.name,
    competition: competitions.name,
    homeFt: matchScores.homeScoreFt,
    awayFt: matchScores.awayScoreFt,
  }).from(matches)
    .innerJoin(home, eq(home.id, matches.homeTeamId))
    .innerJoin(away, eq(away.id, matches.awayTeamId))
    .innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId))
    .innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId))
    .leftJoin(matchScores, eq(matchScores.matchId, matches.id))
    .where(and(...filters))
    .orderBy(asc(matches.kickoffAt))
    .limit(801);
  const visible = new Set(input.days);
  const items: CalendarMatch[] = [];
  for (const row of rows.slice(0, 800)) {
    if (!row.kickoffAt) continue;
    const dateKey = bucketDate({ kickoff: row.kickoffAt, precision: row.precision, timeZone: input.timeZone });
    if (!dateKey || !visible.has(dateKey)) continue;
    const kickoffDisplay = formatMatchKickoff({ kickoffAt: row.kickoffAt, kickoffPrecision: row.precision });
    const role = calendarRole(row.status, row.kickoffAt, input.now);
    items.push({
      id: row.id,
      home: row.home,
      away: row.away,
      competition: row.competition,
      status: row.status,
      role,
      label: roleLabel(role, row.status),
      score: formatPair(row.homeFt, row.awayFt),
      time: kickoffDisplay.showTime ? localTime(row.kickoffAt, input.timeZone) : null,
      dateKey,
      exportable: icsEligible(row.status, row.kickoffAt, row.precision, input.now),
    });
  }
  return { matches: items, capped: rows.length > 800 };
}

export async function loadExportMatches(input: { start: Date; end: Date; competition: string | null; teamId: string | null; favoriteTeamIds: string[] | null; now: Date; matchId: string | null }) {
  const db = getDb();
  const filters = [gte(matches.kickoffAt, input.start), lt(matches.kickoffAt, input.end), eq(matches.status, "scheduled")];
  if (input.matchId) filters.push(eq(matches.id, input.matchId));
  if (input.competition) filters.push(eq(competitions.slug, input.competition));
  if (input.teamId) filters.push(or(eq(matches.homeTeamId, input.teamId), eq(matches.awayTeamId, input.teamId))!);
  if (input.favoriteTeamIds) {
    if (input.favoriteTeamIds.length === 0) return [];
    filters.push(or(inArray(matches.homeTeamId, input.favoriteTeamIds), inArray(matches.awayTeamId, input.favoriteTeamIds))!);
  }
  const rows = await db.select({
    id: matches.id, status: matches.status, kickoffAt: matches.kickoffAt, precision: matches.kickoffPrecision, home: home.name, away: away.name,
  }).from(matches)
    .innerJoin(home, eq(home.id, matches.homeTeamId))
    .innerJoin(away, eq(away.id, matches.awayTeamId))
    .innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId))
    .innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId))
    .where(and(...filters))
    .orderBy(asc(matches.kickoffAt))
    .limit(200);
  return rows.flatMap((row) => row.kickoffAt && icsEligible(row.status, row.kickoffAt, row.precision, input.now) ? [{ id: row.id, home: row.home, away: row.away, kickoff: row.kickoffAt }] : []);
}

export async function loadFavoriteTeamIds(profileId: string) {
  const db = getDb();
  const rows = await db.select({ teamId: userFavorites.teamId }).from(userFavorites).where(and(eq(userFavorites.userProfileId, profileId), eq(userFavorites.favoriteType, "team")));
  return rows.flatMap((row) => row.teamId ? [row.teamId] : []);
}

export async function loadUpcomingFavoriteFixtures(teamIds: string[], now: Date) {
  if (teamIds.length === 0) return [];
  const data = await loadCalendar({
    start: now,
    end: new Date(now.getTime() + 1000 * 60 * 60 * 24 * 120),
    days: Array.from({ length: 120 }, (_, index) => new Date(now.getTime() + index * 86400000).toISOString().slice(0, 10)),
    timeZone: "UTC",
    competition: null,
    teamId: null,
    favoriteTeamIds: teamIds,
    now,
  });
  return data.matches.filter((match) => match.role === "upcoming" || match.role === "live").slice(0, 6);
}
