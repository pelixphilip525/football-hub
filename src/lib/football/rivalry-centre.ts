import { and, asc, count, desc, eq, ilike, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { competitionSeasons, competitions, countries, seasons, teams } from "@/lib/db/schema/core";
import { rivalries } from "@/lib/db/schema/history";
import { matchScores, matches } from "@/lib/db/schema/matches";
import { isMatchId } from "@/lib/football/match-centre";
import { parsePairSlug, summarizeEncounters, type Encounter } from "@/lib/football/head-to-head";

export const RIVALRY_PAGE_SIZE = 24;

export async function loadRivalryDirectory(input: { q: string | null; kind: "club" | "national"; countryId: string | null; page: number }) {
  const db = getDb();
  const kind = input.kind === "national" ? "national" : "club";
  const term = input.q?.slice(0, 80).replace(/[%_]/g, "").trim();
  const country = input.countryId && isMatchId(input.countryId) ? input.countryId : null;
  const teamFilters = [eq(teams.teamKind, kind), eq(teams.isArchived, false), sql`exists (select 1 from matches.matches m where m.home_team_id = core.teams.id or m.away_team_id = core.teams.id)`];
  if (country) teamFilters.push(eq(teams.countryId, country));
  if (term) teamFilters.push(ilike(teams.name, `%${term}%`));
  const [options, countryRows, total, stored] = await Promise.all([
    db.select({ slug: teams.slug, name: teams.name }).from(teams).where(and(...teamFilters)).orderBy(asc(teams.name)).limit(400),
    db.select({ id: countries.id, name: countries.name }).from(teams).innerJoin(countries, eq(countries.id, teams.countryId)).where(and(eq(teams.teamKind, kind), eq(teams.isArchived, false))).groupBy(countries.id, countries.name).orderBy(asc(countries.name)),
    db.select({ n: count() }).from(rivalries),
    db.select({ id: rivalries.id, name: rivalries.name, a: rivalries.teamAId, b: rivalries.teamBId }).from(rivalries).orderBy(desc(rivalries.createdAt)).limit(RIVALRY_PAGE_SIZE + 1).offset(Math.max(0, input.page - 1) * RIVALRY_PAGE_SIZE),
  ]);
  return { teams: options, countries: countryRows, total: Number(total[0]?.n ?? 0), rivalries: stored.slice(0, RIVALRY_PAGE_SIZE), hasNext: stored.length > RIVALRY_PAGE_SIZE };
}

export async function searchRivalries(q: string) {
  const term = q.slice(0, 80).replace(/[%_]/g, "").trim();
  if (!term) return [];
  const db = getDb();
  return db.select({ id: rivalries.id, name: rivalries.name }).from(rivalries).where(ilike(rivalries.name, `%${term}%`)).limit(8);
}

export async function loadHeadToHead(slug: string) {
  const pair = parsePairSlug(slug);
  if (!pair) return null;
  const db = getDb();
  const sides = await db.select({ id: teams.id, slug: teams.slug, name: teams.name, kind: teams.teamKind, country: countries.name }).from(teams).leftJoin(countries, eq(countries.id, teams.countryId)).where(or(eq(teams.slug, pair.left), eq(teams.slug, pair.right)));
  if (sides.length !== 2) return null;
  const left = sides.find((team) => team.slug === pair.left)!;
  const right = sides.find((team) => team.slug === pair.right)!;
  const [designation] = await db.select({ id: rivalries.id, name: rivalries.name, description: rivalries.description }).from(rivalries).where(or(and(eq(rivalries.teamAId, left.id), eq(rivalries.teamBId, right.id)), and(eq(rivalries.teamAId, right.id), eq(rivalries.teamBId, left.id)))).limit(1);
  const rows = await db.select({
    id: matches.id, kickoff: matches.kickoffAt, status: matches.status, homeId: matches.homeTeamId, awayId: matches.awayTeamId,
    homeFt: matchScores.homeScoreFt, awayFt: matchScores.awayScoreFt, homePen: matchScores.homeScorePen, awayPen: matchScores.awayScorePen,
    competition: competitions.name, competitionSlug: competitions.slug, season: seasons.label,
  }).from(matches).leftJoin(matchScores, eq(matchScores.matchId, matches.id)).innerJoin(competitionSeasons, eq(competitionSeasons.id, matches.competitionSeasonId)).innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId)).innerJoin(seasons, eq(seasons.id, competitionSeasons.seasonId)).where(or(and(eq(matches.homeTeamId, left.id), eq(matches.awayTeamId, right.id)), and(eq(matches.homeTeamId, right.id), eq(matches.awayTeamId, left.id)))).orderBy(desc(matches.kickoffAt)).limit(500);
  const encounters: Encounter[] = rows.map((row) => ({ ...row, kickoff: row.kickoff ? new Date(row.kickoff).toISOString() : null }));
  return { left, right, designation: designation ?? null, summary: summarizeEncounters(left.id, right.id, encounters), recent: encounters.slice(0, 12), capped: rows.length === 500 };
}
