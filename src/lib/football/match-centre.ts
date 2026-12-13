import { unstable_cache } from "next/cache";
import { and, asc, desc, eq, gte, lt, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/lib/db/client";
import { competitions, competitionSeasons, countries, seasons, stadiums, teams } from "@/lib/db/schema/core";
import { matchEvents, matchLineups, matchScores, matches } from "@/lib/db/schema/matches";
import { playerMatchStatistics } from "@/lib/db/schema/statistics";
import { formatMatchKickoff } from "@/lib/football/kickoff-display";
import { parseMatchday } from "@/lib/football/homepage";
import type { MediaAssetDto } from "@/lib/media/read-models";

export const MATCH_PAGE_SIZE = 18;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isMatchId(value: string) {
  return UUID.test(value);
}

export function formatPair(home: number | null, away: number | null) {
  if (home == null || away == null) return null;
  return `${home}–${away}`;
}

export function isUpcomingFixture(status: string, kickoffAt: Date | string | null, now: Date) {
  if (status !== "scheduled" || !kickoffAt) return false;
  const kickoff = new Date(kickoffAt);
  return !Number.isNaN(kickoff.getTime()) && kickoff.getTime() >= now.getTime();
}

export function dayRelation(day: string, today: string) {
  if (day === today) return "today" as const;
  return day > today ? "future" as const : "historical" as const;
}

export type MatchCard = {
  id: string;
  competition: string;
  competitionId: string;
  home: string;
  away: string;
  status: string;
  live: boolean;
  upcoming: boolean;
  score: string | null;
  date: string | null;
  time: string | null;
  homeAsset: MediaAssetDto | null;
  awayAsset: MediaAssetDto | null;
};

export function presentMatch(input: {
  id: string;
  competition: string;
  competitionId: string;
  home: string;
  away: string;
  status: string;
  kickoffAt: Date | string | null;
  kickoffPrecision: string | null;
  homeFt: number | null;
  awayFt: number | null;
  now: Date;
  homeAsset?: MediaAssetDto | null;
  awayAsset?: MediaAssetDto | null;
}): MatchCard {
  const kickoff = formatMatchKickoff({ kickoffAt: input.kickoffAt, kickoffPrecision: input.kickoffPrecision });
  return {
    id: input.id,
    competition: input.competition,
    competitionId: input.competitionId,
    home: input.home,
    away: input.away,
    status: input.status,
    live: input.status === "live",
    upcoming: isUpcomingFixture(input.status, input.kickoffAt, input.now),
    score: formatPair(input.homeFt, input.awayFt),
    date: kickoff.isoDate,
    time: kickoff.showTime && input.kickoffAt ? new Date(input.kickoffAt).toISOString().slice(11, 16) : null,
    homeAsset: input.homeAsset ?? null,
    awayAsset: input.awayAsset ?? null,
  };
}

export type ScoreBreakdown = {
  regulation: string | null;
  extraTime: string | null;
  penalties: string | null;
};

export function presentScores(input: {
  homeFt: number | null;
  awayFt: number | null;
  homeEt: number | null;
  awayEt: number | null;
  homePen: number | null;
  awayPen: number | null;
}): ScoreBreakdown {
  return {
    regulation: formatPair(input.homeFt, input.awayFt),
    extraTime: formatPair(input.homeEt, input.awayEt),
    penalties: formatPair(input.homePen, input.awayPen),
  };
}

async function adjacentDay(day: string, direction: "prev" | "next") {
  const db = getDb();
  const start = new Date(`${day}T00:00:00.000Z`);
  const rows = await db
    .select({ day: sql<string>`to_char(${matches.kickoffAt} at time zone 'utc', 'YYYY-MM-DD')` })
    .from(matches)
    .where(direction === "prev" ? lt(matches.kickoffAt, start) : gte(matches.kickoffAt, new Date(start.getTime() + 86_400_000)))
    .groupBy(sql`to_char(${matches.kickoffAt} at time zone 'utc', 'YYYY-MM-DD')`)
    .orderBy(direction === "prev" ? desc(sql`to_char(${matches.kickoffAt} at time zone 'utc', 'YYYY-MM-DD')`) : asc(sql`to_char(${matches.kickoffAt} at time zone 'utc', 'YYYY-MM-DD')`))
    .limit(1);
  return rows[0] ? String(rows[0].day).slice(0, 10) : null;
}

async function loadDirectory(nowIso: string, day: string | null, status: string | null, competitionId: string | null, countryId: string | null, page: number) {
  const now = new Date(nowIso);
  const today = nowIso.slice(0, 10);
  const db = getDb();
  const [latestRow, competitionsRows, countryRows] = await Promise.all([
    db.select({ day: sql<string>`to_char(max(${matches.kickoffAt}) at time zone 'utc', 'YYYY-MM-DD')` }).from(matches),
    db.select({ id: competitions.id, name: competitions.name }).from(competitions).where(eq(competitions.isArchived, false)).orderBy(asc(competitions.name)).limit(20),
    db.select({ id: countries.id, name: countries.name }).from(countries).orderBy(asc(countries.name)).limit(40),
  ]);
  const latest = latestRow[0]?.day ? String(latestRow[0].day).slice(0, 10) : null;
  const selected = day ?? (today === latest ? today : latest);
  if (!selected) {
    return { today, latest, day: null, relation: "historical" as const, matches: [] as MatchCard[], hasNext: false, page, competitions: competitionsRows, countries: countryRows, previousDay: null, nextDay: null };
  }
  const start = new Date(`${selected}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 86_400_000);
  const home = alias(teams, "directory_home");
  const away = alias(teams, "directory_away");
  const filters = [gte(matches.kickoffAt, start), lt(matches.kickoffAt, end)];
  if (status === "live") filters.push(eq(matches.status, "live"));
  if (status === "finished") filters.push(eq(matches.status, "finished"));
  if (status === "upcoming") filters.push(and(eq(matches.status, "scheduled"), gte(matches.kickoffAt, now))!);
  if (competitionId && isMatchId(competitionId)) filters.push(eq(competitions.id, competitionId));
  if (countryId && isMatchId(countryId)) filters.push(eq(competitions.countryId, countryId));
  const rows = await db
    .select({
      id: matches.id,
      competition: competitions.name,
      competitionId: competitions.id,
      home: home.name,
      away: away.name,
      status: matches.status,
      kickoffAt: matches.kickoffAt,
      kickoffPrecision: matches.kickoffPrecision,
      homeFt: matchScores.homeScoreFt,
      awayFt: matchScores.awayScoreFt,
    })
    .from(matches)
    .innerJoin(home, eq(home.id, matches.homeTeamId))
    .innerJoin(away, eq(away.id, matches.awayTeamId))
    .innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId))
    .innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId))
    .leftJoin(matchScores, eq(matchScores.matchId, matches.id))
    .where(and(...filters))
    .orderBy(asc(matches.kickoffAt), asc(matches.id))
    .limit(MATCH_PAGE_SIZE + 1)
    .offset((page - 1) * MATCH_PAGE_SIZE);
  const [previousDay, nextDay] = await Promise.all([adjacentDay(selected, "prev"), adjacentDay(selected, "next")]);
  return {
    today,
    latest,
    day: selected,
    relation: dayRelation(selected, today),
    matches: rows.slice(0, MATCH_PAGE_SIZE).map((row) => presentMatch({ ...row, now })),
    hasNext: rows.length > MATCH_PAGE_SIZE,
    page,
    competitions: competitionsRows,
    countries: countryRows,
    previousDay,
    nextDay,
  };
}

const cachedDirectory = unstable_cache(loadDirectory, ["match-directory-1"], { revalidate: 120 });

export async function loadMatchDirectory(now: Date, input: { day: string | null; status: string | null; competitionId: string | null; countryId: string | null; page: number }) {
  const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString();
  return cachedDirectory(minute, parseMatchday(input.day), input.status, input.competitionId, input.countryId, input.page);
}

export async function loadMatchDetail(id: string, now: Date) {
  if (!isMatchId(id)) return null;
  const db = getDb();
  const home = alias(teams, "detail_home");
  const away = alias(teams, "detail_away");
  const [row] = await db
    .select({
      id: matches.id,
      status: matches.status,
      kickoffAt: matches.kickoffAt,
      kickoffPrecision: matches.kickoffPrecision,
      roundName: matches.roundName,
      matchday: matches.matchday,
      updatedAt: matches.updatedAt,
      seasonId: matches.competitionSeasonId,
      homeTeamId: matches.homeTeamId,
      awayTeamId: matches.awayTeamId,
      home: home.name,
      away: away.name,
      homeSlug: home.slug,
      awaySlug: away.slug,
      homeKind: home.teamKind,
      awayKind: away.teamKind,
      competition: competitions.name,
      competitionSlug: competitions.slug,
      season: competitionSeasons.name,
      seasonLabel: seasons.label,
      stadium: stadiums.name,
      stadiumSlug: stadiums.slug,
      city: stadiums.city,
      homeFt: matchScores.homeScoreFt,
      awayFt: matchScores.awayScoreFt,
      homeEt: matchScores.homeScoreEt,
      awayEt: matchScores.awayScoreEt,
      homePen: matchScores.homeScorePen,
      awayPen: matchScores.awayScorePen,
    })
    .from(matches)
    .innerJoin(home, eq(home.id, matches.homeTeamId))
    .innerJoin(away, eq(away.id, matches.awayTeamId))
    .innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId))
    .innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId))
    .innerJoin(seasons, eq(seasons.id, competitionSeasons.seasonId))
    .leftJoin(stadiums, eq(stadiums.id, matches.stadiumId))
    .leftJoin(matchScores, eq(matchScores.matchId, matches.id))
    .where(eq(matches.id, id))
    .limit(1);
  if (!row) return null;
  const [events, lineups, stats, related, h2h] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(matchEvents).where(eq(matchEvents.matchId, id)),
    db.select({ n: sql<number>`count(*)::int` }).from(matchLineups).where(eq(matchLineups.matchId, id)),
    db.select({ n: sql<number>`count(*)::int` }).from(playerMatchStatistics).where(eq(playerMatchStatistics.matchId, id)),
    db.select({
      id: matches.id,
      home: home.name,
      away: away.name,
      status: matches.status,
      kickoffAt: matches.kickoffAt,
      kickoffPrecision: matches.kickoffPrecision,
      homeFt: matchScores.homeScoreFt,
      awayFt: matchScores.awayScoreFt,
    })
      .from(matches)
      .innerJoin(home, eq(home.id, matches.homeTeamId))
      .innerJoin(away, eq(away.id, matches.awayTeamId))
      .leftJoin(matchScores, eq(matchScores.matchId, matches.id))
      .where(and(eq(matches.competitionSeasonId, row.seasonId), ne(matches.id, id)))
      .orderBy(desc(matches.kickoffAt))
      .limit(6),
    db.select({
      id: matches.id,
      home: home.name,
      away: away.name,
      kickoffAt: matches.kickoffAt,
      kickoffPrecision: matches.kickoffPrecision,
      homeFt: matchScores.homeScoreFt,
      awayFt: matchScores.awayScoreFt,
    })
      .from(matches)
      .innerJoin(home, eq(home.id, matches.homeTeamId))
      .innerJoin(away, eq(away.id, matches.awayTeamId))
      .leftJoin(matchScores, eq(matchScores.matchId, matches.id))
      .where(and(
        ne(matches.id, id),
        eq(matches.status, "finished"),
        or(
          and(eq(matches.homeTeamId, row.homeTeamId), eq(matches.awayTeamId, row.awayTeamId)),
          and(eq(matches.homeTeamId, row.awayTeamId), eq(matches.awayTeamId, row.homeTeamId)),
        ),
      ))
      .orderBy(desc(matches.kickoffAt))
      .limit(6),
  ]);
  const kickoff = formatMatchKickoff({ kickoffAt: row.kickoffAt, kickoffPrecision: row.kickoffPrecision });
  return {
    id: row.id,
    competition: row.competition,
    competitionSlug: row.competitionSlug,
    season: row.season,
    seasonLabel: row.seasonLabel,
    round: row.roundName ?? (row.matchday ? `Matchday ${row.matchday}` : null),
    home: row.home,
    away: row.away,
    homeSlug: row.homeSlug,
    awaySlug: row.awaySlug,
    homeKind: row.homeKind,
    awayKind: row.awayKind,
    status: row.status,
    live: row.status === "live",
    score: formatPair(row.homeFt, row.awayFt),
    scores: presentScores(row),
    date: kickoff.isoDate,
    time: kickoff.showTime && row.kickoffAt ? row.kickoffAt.toISOString().slice(11, 16) : null,
    kickoffReason: kickoff.reason,
    stadium: row.stadium,
    stadiumSlug: row.stadiumSlug,
    city: row.city,
    updatedAt: row.updatedAt.toISOString(),
    relation: kickoff.isoDate ? dayRelation(kickoff.isoDate, now.toISOString().slice(0, 10)) : "historical",
    availability: {
      events: Number(events[0]?.n ?? 0),
      lineups: Number(lineups[0]?.n ?? 0),
      statistics: Number(stats[0]?.n ?? 0),
    },
    related: related.map((item) => ({
      id: item.id,
      label: `${item.home} ${formatPair(item.homeFt, item.awayFt) ?? "–"} ${item.away}`,
      date: formatMatchKickoff({ kickoffAt: item.kickoffAt, kickoffPrecision: item.kickoffPrecision }).isoDate,
    })),
    h2h: h2h.map((item) => ({
      id: item.id,
      label: `${item.home} ${formatPair(item.homeFt, item.awayFt) ?? "–"} ${item.away}`,
      date: formatMatchKickoff({ kickoffAt: item.kickoffAt, kickoffPrecision: item.kickoffPrecision }).isoDate,
    })),
  };
}

