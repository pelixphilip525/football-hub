import { and, asc, count, desc, eq, ilike, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { competitionSeasons, competitions, players, seasons, teams } from "@/lib/db/schema/core";
import { awardWinners, awards, competitionChampions, historicalMilestones, teamAchievements, trophies } from "@/lib/db/schema/history";
import { matchScores, matches } from "@/lib/db/schema/matches";
import { isCompetitionSlug } from "@/lib/football/competition-centre";
import { isMatchId } from "@/lib/football/match-centre";

export const HERITAGE_PAGE_SIZE = 24;

export async function loadLegends(input: { q: string | null; page: number }) {
  const db = getDb();
  const term = input.q?.slice(0, 80).replace(/[%_]/g, "").trim();
  const filters = [eq(historicalMilestones.entityKind, "legend")];
  if (term) filters.push(ilike(historicalMilestones.title, `%${term}%`));
  const where = and(...filters);
  const [rows, total] = await Promise.all([
    db.select({ id: historicalMilestones.id, title: historicalMilestones.title, date: historicalMilestones.occurredOn, entityId: historicalMilestones.entityId, confidence: historicalMilestones.confidence }).from(historicalMilestones).where(where).orderBy(desc(historicalMilestones.occurredOn)).limit(HERITAGE_PAGE_SIZE + 1).offset(Math.max(0, input.page - 1) * HERITAGE_PAGE_SIZE),
    db.select({ n: count() }).from(historicalMilestones).where(where),
  ]);
  return { legends: rows.slice(0, HERITAGE_PAGE_SIZE), hasNext: rows.length > HERITAGE_PAGE_SIZE, total: Number(total[0]?.n ?? 0) };
}

export async function loadLegend(id: string) {
  if (!isMatchId(id)) return null;
  const db = getDb();
  const [row] = await db.select({ id: historicalMilestones.id, title: historicalMilestones.title, date: historicalMilestones.occurredOn, description: historicalMilestones.description, source: historicalMilestones.sourceRef, confidence: historicalMilestones.confidence, entityId: historicalMilestones.entityId }).from(historicalMilestones).where(and(eq(historicalMilestones.id, id), eq(historicalMilestones.entityKind, "legend"))).limit(1);
  if (!row) return null;
  const [player] = row.entityId ? await db.select({ slug: players.slug, name: players.displayName }).from(players).where(eq(players.id, row.entityId)).limit(1) : [];
  return { ...row, player: player ?? null };
}

export async function loadHistoryDirectory(input: { q: string | null; year: number | null; page: number }) {
  const db = getDb();
  const term = input.q?.slice(0, 80).replace(/[%_]/g, "").trim();
  const filters = [eq(competitions.isArchived, false)];
  if (term) filters.push(ilike(competitions.name, `%${term}%`));
  if (input.year) filters.push(eq(seasons.startYear, input.year));
  const where = and(...filters);
  const [rows, years, milestones, historic] = await Promise.all([
    db.select({
      slug: competitions.slug,
      name: competitions.name,
      seasons: sql<number>`count(distinct ${competitionSeasons.id})::int`,
    }).from(competitions).leftJoin(competitionSeasons, eq(competitionSeasons.competitionId, competitions.id)).leftJoin(seasons, eq(seasons.id, competitionSeasons.seasonId)).where(where).groupBy(competitions.id, competitions.slug, competitions.name).orderBy(asc(competitions.name)).limit(HERITAGE_PAGE_SIZE + 1).offset(Math.max(0, input.page - 1) * HERITAGE_PAGE_SIZE),
    db.select({ year: seasons.startYear }).from(seasons).groupBy(seasons.startYear).orderBy(desc(seasons.startYear)),
    db.select({ id: historicalMilestones.id, title: historicalMilestones.title, date: historicalMilestones.occurredOn, confidence: historicalMilestones.confidence }).from(historicalMilestones).where(sql`${historicalMilestones.entityKind} <> 'legend'`).orderBy(desc(historicalMilestones.occurredOn)).limit(12),
    input.year ? db.select({ id: matches.id, kickoff: matches.kickoffAt, status: matches.status }).from(matches).innerJoin(matchScores, eq(matchScores.matchId, matches.id)).where(and(eq(matches.status, "finished"), sql`${matchScores.homeScoreFt} is not null`, sql`${matchScores.awayScoreFt} is not null`, sql`extract(year from ${matches.kickoffAt}) = ${input.year}`)).orderBy(desc(matches.kickoffAt)).limit(HERITAGE_PAGE_SIZE) : Promise.resolve([]),
  ]);
  return { competitions: rows.slice(0, HERITAGE_PAGE_SIZE), hasNext: rows.length > HERITAGE_PAGE_SIZE, years: years.map((row) => row.year), milestones, matches: historic };
}

export async function loadHistoryCompetition(slug: string) {
  if (!isCompetitionSlug(slug)) return null;
  const db = getDb();
  const [competition] = await db.select({ id: competitions.id, slug: competitions.slug, name: competitions.name }).from(competitions).where(and(eq(competitions.slug, slug), eq(competitions.isArchived, false))).limit(1);
  if (!competition) return null;
  const seasonsRows = await db.select({
    label: seasons.label, startYear: seasons.startYear, current: competitionSeasons.isCurrent, champion: teams.name, championSlug: teams.slug, championKind: teams.teamKind,
  }).from(competitionSeasons).innerJoin(seasons, eq(seasons.id, competitionSeasons.seasonId)).leftJoin(competitionChampions, eq(competitionChampions.competitionSeasonId, competitionSeasons.id)).leftJoin(teams, eq(teams.id, competitionChampions.teamId)).where(eq(competitionSeasons.competitionId, competition.id)).orderBy(desc(seasons.startYear));
  return { ...competition, seasons: seasonsRows };
}

export async function loadAwardsDirectory(input: { q: string | null }) {
  const db = getDb();
  const term = input.q?.slice(0, 80).replace(/[%_]/g, "").trim();
  const awardWhere = term ? ilike(awards.name, `%${term}%`) : undefined;
  const trophyWhere = term ? ilike(trophies.name, `%${term}%`) : undefined;
  const [awardRows, trophyRows, winners, honours, champions] = await Promise.all([
    db.select({ slug: awards.slug, name: awards.name, scope: awards.awardScope }).from(awards).where(awardWhere).orderBy(asc(awards.name)).limit(HERITAGE_PAGE_SIZE),
    db.select({ slug: trophies.slug, name: trophies.name }).from(trophies).where(trophyWhere).orderBy(asc(trophies.name)).limit(HERITAGE_PAGE_SIZE),
    db.select({ n: count() }).from(awardWinners),
    db.select({ n: count() }).from(teamAchievements),
    db.select({ n: count() }).from(competitionChampions),
  ]);
  return { awards: awardRows, trophies: trophyRows, winners: Number(winners[0]?.n ?? 0), honours: Number(honours[0]?.n ?? 0), champions: Number(champions[0]?.n ?? 0) };
}

export async function loadAward(slug: string) {
  if (!isCompetitionSlug(slug)) return null;
  const db = getDb();
  const [award] = await db.select({ id: awards.id, slug: awards.slug, name: awards.name, scope: awards.awardScope }).from(awards).where(eq(awards.slug, slug)).limit(1);
  if (award) {
    const winners = await db.select({ id: awardWinners.id, year: awardWinners.year, player: players.displayName, playerSlug: players.slug, team: teams.name, teamSlug: teams.slug, teamKind: teams.teamKind, source: awardWinners.sourceRef }).from(awardWinners).leftJoin(players, eq(players.id, awardWinners.playerId)).leftJoin(teams, eq(teams.id, awardWinners.teamId)).where(eq(awardWinners.awardId, award.id)).orderBy(desc(awardWinners.year));
    return { kind: "award" as const, ...award, winners };
  }
  const [trophy] = await db.select({ id: trophies.id, slug: trophies.slug, name: trophies.name }).from(trophies).where(eq(trophies.slug, slug)).limit(1);
  if (!trophy) return null;
  const rows = await db.select({ id: teamAchievements.id, title: teamAchievements.title, date: teamAchievements.achievedOn, team: teams.name, teamSlug: teams.slug, teamKind: teams.teamKind, source: teamAchievements.sourceRef }).from(teamAchievements).innerJoin(teams, eq(teams.id, teamAchievements.teamId)).where(eq(teamAchievements.trophyId, trophy.id)).orderBy(desc(teamAchievements.achievedOn));
  return { kind: "trophy" as const, ...trophy, rows };
}

export async function loadPlayerAwards(playerId: string) {
  const db = getDb();
  return db.select({ id: awardWinners.id, year: awardWinners.year, name: awards.name, slug: awards.slug }).from(awardWinners).innerJoin(awards, eq(awards.id, awardWinners.awardId)).where(eq(awardWinners.playerId, playerId)).orderBy(desc(awardWinners.year)).limit(20);
}

export async function loadClubHonours(teamId: string) {
  const db = getDb();
  const [achievements, champions] = await Promise.all([
    db.select({ id: teamAchievements.id, title: teamAchievements.title, date: teamAchievements.achievedOn, trophy: trophies.slug }).from(teamAchievements).leftJoin(trophies, eq(trophies.id, teamAchievements.trophyId)).where(eq(teamAchievements.teamId, teamId)).orderBy(desc(teamAchievements.achievedOn)).limit(20),
    db.select({ id: competitionChampions.id, competition: competitions.name, slug: competitions.slug, season: seasons.label }).from(competitionChampions).innerJoin(competitionSeasons, eq(competitionSeasons.id, competitionChampions.competitionSeasonId)).innerJoin(competitions, eq(competitions.id, competitionSeasons.competitionId)).innerJoin(seasons, eq(seasons.id, competitionSeasons.seasonId)).where(eq(competitionChampions.teamId, teamId)).orderBy(desc(seasons.startYear)).limit(20),
  ]);
  return { achievements, champions };
}
