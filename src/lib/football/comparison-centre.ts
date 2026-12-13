import { and, asc, eq, ilike, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { coaches, players, stadiums, teams } from "@/lib/db/schema/core";
import { readStatisticsFilters } from "@/lib/football/statistics-centre";
import { summarizeTeamRecord } from "@/lib/football/comparison";
import type { Encounter } from "@/lib/football/head-to-head";

export async function loadComparisonChoices(kind: string, q: string | null) {
  const db = getDb();
  const term = q?.slice(0, 80).replace(/[%_]/g, "").trim();
  const like = term ? `%${term}%` : null;
  if (kind === "player") {
    return db.select({ slug: players.slug, name: players.displayName }).from(players).where(and(eq(players.isArchived, false), like ? ilike(players.displayName, like) : sql`true`)).orderBy(asc(players.displayName)).limit(24);
  }
  if (kind === "coach") {
    return db.select({ slug: coaches.slug, name: coaches.displayName }).from(coaches).where(and(eq(coaches.isArchived, false), like ? ilike(coaches.displayName, like) : sql`true`)).orderBy(asc(coaches.displayName)).limit(24);
  }
  if (kind === "stadium") {
    return db.select({ slug: stadiums.slug, name: stadiums.name }).from(stadiums).where(and(eq(stadiums.isArchived, false), like ? ilike(stadiums.name, like) : sql`true`)).orderBy(asc(stadiums.name)).limit(24);
  }
  const teamKind = kind === "national" ? "national" : "club";
  return db.select({ slug: teams.slug, name: teams.name }).from(teams).where(and(eq(teams.teamKind, teamKind), eq(teams.isArchived, false), like ? ilike(teams.name, like) : sql`true`)).orderBy(asc(teams.name)).limit(24);
}

export async function loadNamedTeams(kind: "club" | "national", left: string, right: string) {
  const db = getDb();
  const rows = await db.select({ id: teams.id, slug: teams.slug, name: teams.name, kind: teams.teamKind }).from(teams).where(and(eq(teams.teamKind, kind), or(eq(teams.slug, left), eq(teams.slug, right))));
  if (rows.length !== 2) return null;
  return { left: rows.find((row) => row.slug === left)!, right: rows.find((row) => row.slug === right)! };
}

export async function loadTeamComparison(leftId: string, rightId: string, query: Record<string, string | undefined>) {
  const filters = readStatisticsFilters(query);
  const db = getDb();
  const rows = await db.execute<{ id: string; kickoff: string | null; status: string; home_id: string; away_id: string; home_ft: number | null; away_ft: number | null; home_pen: number | null; away_pen: number | null; competition: string; competition_slug: string; season: string }>(sql`
    select m.id::text as id, m.kickoff_at::text as kickoff, m.status, m.home_team_id::text as home_id, m.away_team_id::text as away_id,
      s.home_score_ft as home_ft, s.away_score_ft as away_ft, s.home_score_pen as home_pen, s.away_score_pen as away_pen,
      c.name as competition, c.slug as competition_slug, se.label as season
    from matches.matches m
    left join matches.match_scores s on s.match_id = m.id
    join core.competition_seasons cs on cs.id = m.competition_season_id
    join core.competitions c on c.id = cs.competition_id
    join core.seasons se on se.id = cs.season_id
    where (m.home_team_id in (${leftId}::uuid, ${rightId}::uuid) or m.away_team_id in (${leftId}::uuid, ${rightId}::uuid))
      ${filters.competition ? sql`and c.slug = ${filters.competition}` : sql``}
      ${filters.season ? sql`and se.label = ${filters.season}` : sql``}
      ${filters.from ? sql`and m.kickoff_at >= ${filters.from}::date` : sql``}
      ${filters.to ? sql`and m.kickoff_at < (${filters.to}::date + interval '1 day')` : sql``}
    order by m.kickoff_at desc nulls last
    limit 2000
  `);
  const encounters: Encounter[] = rows.rows.map((row) => ({
    id: row.id, kickoff: row.kickoff, status: row.status, homeId: row.home_id, awayId: row.away_id,
    homeFt: row.home_ft, awayFt: row.away_ft, homePen: row.home_pen, awayPen: row.away_pen,
    competition: row.competition, competitionSlug: row.competition_slug, season: row.season,
  }));
  return {
    left: summarizeTeamRecord(leftId, encounters),
    right: summarizeTeamRecord(rightId, encounters),
    capped: rows.rows.length === 2000,
    filters,
  };
}

export function choiceHref(kind: string, selected: string | null, slug: string) {
  if (!selected) return `/comparisons?kind=${kind}&a=${slug}`;
  if (selected === slug) return `/comparisons?kind=${kind}&a=${slug}&same=1`;
  return null;
}
