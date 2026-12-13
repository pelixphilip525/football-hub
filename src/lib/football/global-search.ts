import { and, asc, desc, eq, ilike, or } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { coaches, competitions, players, stadiums, teams } from "@/lib/db/schema/core";
import { matches } from "@/lib/db/schema/matches";
import { awards, historicalMilestones, rivalries, transfers } from "@/lib/db/schema/history";
import { searchNewsArticles } from "@/lib/news/articles";
import { alias } from "drizzle-orm/pg-core";

export type SearchHit = { id: string; label: string; href: string };
export type SearchGroup = { id: string; title: string; hits: SearchHit[]; empty: string; hasNext: boolean };

const PAGE = 8;
const home = alias(teams, "search_home");
const away = alias(teams, "search_away");

function termOf(value: string) {
  return `%${value.slice(0, 80).replace(/[%_]/g, "")}%`;
}

async function pageOf(load: (limit: number, offset: number) => Promise<SearchHit[]>, page: number): Promise<Pick<SearchGroup, "hits" | "hasNext">> {
  const rows = await load(PAGE + 1, (page - 1) * PAGE);
  return { hits: rows.slice(0, PAGE), hasNext: rows.length > PAGE };
}

export async function loadGlobalSearch(query: string, page: number): Promise<{ query: string; page: number; groups: SearchGroup[]; elapsedMs: number }> {
  const started = performance.now();
  const q = query.trim().slice(0, 80);
  const pageNumber = Math.max(1, page);
  if (q.length < 2) return { query: q, page: pageNumber, groups: [], elapsedMs: Math.round(performance.now() - started) };
  const term = termOf(q);
  const db = getDb();
  const [clubs, nations, playerRows, coachRows, stadiumRows, competitionRows, matchRows, transferRows, newsRows, legendRows, awardRows, rivalryRows] = await Promise.all([
    pageOf(async (limit, offset) => (await db.select({ id: teams.id, name: teams.name, slug: teams.slug }).from(teams).where(and(eq(teams.teamKind, "club"), eq(teams.isArchived, false), ilike(teams.name, term))).orderBy(asc(teams.name)).limit(limit).offset(offset)).map((row) => ({ id: row.id, label: row.name, href: `/clubs/${row.slug}` })), pageNumber),
    pageOf(async (limit, offset) => (await db.select({ id: teams.id, name: teams.name, slug: teams.slug }).from(teams).where(and(eq(teams.teamKind, "national"), eq(teams.isArchived, false), ilike(teams.name, term))).orderBy(asc(teams.name)).limit(limit).offset(offset)).map((row) => ({ id: row.id, label: row.name, href: `/national-teams/${row.slug}` })), pageNumber),
    pageOf(async (limit, offset) => (await db.select({ id: players.id, name: players.displayName, slug: players.slug }).from(players).where(and(eq(players.isArchived, false), ilike(players.displayName, term))).orderBy(asc(players.displayName)).limit(limit).offset(offset)).map((row) => ({ id: row.id, label: row.name, href: `/players/${row.slug}` })), pageNumber),
    pageOf(async (limit, offset) => (await db.select({ id: coaches.id, name: coaches.displayName, slug: coaches.slug }).from(coaches).where(and(eq(coaches.isArchived, false), ilike(coaches.displayName, term))).orderBy(asc(coaches.displayName)).limit(limit).offset(offset)).map((row) => ({ id: row.id, label: row.name, href: `/coaches/${row.slug}` })), pageNumber),
    pageOf(async (limit, offset) => (await db.select({ id: stadiums.id, name: stadiums.name, slug: stadiums.slug }).from(stadiums).where(and(eq(stadiums.isArchived, false), ilike(stadiums.name, term))).orderBy(asc(stadiums.name)).limit(limit).offset(offset)).map((row) => ({ id: row.id, label: row.name, href: `/stadiums/${row.slug}` })), pageNumber),
    pageOf(async (limit, offset) => (await db.select({ id: competitions.id, name: competitions.name, slug: competitions.slug }).from(competitions).where(and(eq(competitions.isArchived, false), ilike(competitions.name, term))).orderBy(asc(competitions.name)).limit(limit).offset(offset)).map((row) => ({ id: row.id, label: row.name, href: `/competitions/${row.slug}` })), pageNumber),
    pageOf(async (limit, offset) => (await db.select({ id: matches.id, home: home.name, away: away.name }).from(matches).innerJoin(home, eq(home.id, matches.homeTeamId)).innerJoin(away, eq(away.id, matches.awayTeamId)).where(or(ilike(home.name, term), ilike(away.name, term))).orderBy(desc(matches.kickoffAt)).limit(limit).offset(offset)).map((row) => ({ id: row.id, label: `${row.home} vs ${row.away}`, href: `/matches/${row.id}` })), pageNumber),
    pageOf(async (limit, offset) => (await db.select({ id: transfers.id, name: players.displayName }).from(transfers).innerJoin(players, eq(players.id, transfers.playerId)).where(ilike(players.displayName, term)).orderBy(desc(transfers.effectiveDate)).limit(limit).offset(offset)).map((row) => ({ id: row.id, label: row.name, href: `/transfers/${row.id}` })), pageNumber).catch(() => ({ hits: [], hasNext: false })),
    pageOf((limit, offset) => searchNewsArticles(q, limit, offset), pageNumber).catch(() => ({ hits: [], hasNext: false })),
    pageOf(async (limit, offset) => (await db.select({ id: historicalMilestones.id, title: historicalMilestones.title }).from(historicalMilestones).where(and(eq(historicalMilestones.entityKind, "legend"), ilike(historicalMilestones.title, term))).orderBy(asc(historicalMilestones.title)).limit(limit).offset(offset)).map((row) => ({ id: row.id, label: row.title, href: `/legends/${row.id}` })), pageNumber).catch(() => ({ hits: [], hasNext: false })),
    pageOf(async (limit, offset) => (await db.select({ id: awards.id, name: awards.name, slug: awards.slug }).from(awards).where(ilike(awards.name, term)).orderBy(asc(awards.name)).limit(limit).offset(offset)).map((row) => ({ id: row.id, label: row.name, href: `/awards/${row.slug}` })), pageNumber).catch(() => ({ hits: [], hasNext: false })),
    pageOf(async (limit, offset) => (await db.select({ id: rivalries.id, name: rivalries.name }).from(rivalries).where(ilike(rivalries.name, term)).orderBy(asc(rivalries.name)).limit(limit).offset(offset)).flatMap((row) => row.name ? [{ id: row.id, label: row.name, href: "/rivalries" }] : []), pageNumber).catch(() => ({ hits: [], hasNext: false })),
  ]);
  const groups: SearchGroup[] = [
    { id: "clubs", title: "Clubs", empty: "No club found.", ...clubs },
    { id: "nations", title: "National teams", empty: "No national team found.", ...nations },
    { id: "players", title: "Players", empty: "No player found.", ...playerRows },
    { id: "coaches", title: "Coaches", empty: "No coach found.", ...coachRows },
    { id: "stadiums", title: "Stadiums", empty: "No stadium found.", ...stadiumRows },
    { id: "competitions", title: "Competitions", empty: "No competition found.", ...competitionRows },
    { id: "matches", title: "Matches", empty: "No match found.", ...matchRows },
    { id: "transfers", title: "Transfers", empty: "No transfer is stored.", ...transferRows },
    { id: "news", title: "News", empty: "No article is stored.", ...newsRows },
    { id: "legends", title: "Legends", empty: "No legend is stored.", ...legendRows },
    { id: "history", title: "Historical archives", empty: "No archive found.", hits: competitionRows.hits.map((hit) => ({ ...hit, href: hit.href.replace("/competitions/", "/history/") })), hasNext: competitionRows.hasNext },
    { id: "awards", title: "Awards", empty: "No award is stored.", ...awardRows },
    { id: "rivalries", title: "Rivalries", empty: "No rivalry designation is stored.", ...rivalryRows },
  ];
  return { query: q, page: pageNumber, groups, elapsedMs: Math.round(performance.now() - started) };
}
