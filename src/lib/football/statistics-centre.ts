import { sql } from "drizzle-orm";
import { unstable_cache } from "next/cache";
import { getDb } from "@/lib/db/client";
import { isCompetitionSlug } from "@/lib/football/competition-centre";
import { isMatchId } from "@/lib/football/match-centre";

export const RATE_SAMPLE = 8;
export const SIDE_SAMPLE = 4;

export type RegulationOutcome = "home" | "away" | "draw";

export function regulationResult(input: {
  status: string;
  homeFt: number | null;
  awayFt: number | null;
  homePen?: number | null;
  awayPen?: number | null;
}) {
  const shootout = input.homePen != null || input.awayPen != null;
  if (input.status !== "finished" || input.homeFt == null || input.awayFt == null) {
    return { counted: false as const, goals: null, outcome: null as RegulationOutcome | null, shootout };
  }
  const outcome: RegulationOutcome = input.homeFt > input.awayFt ? "home" : input.awayFt > input.homeFt ? "away" : "draw";
  return { counted: true as const, goals: input.homeFt + input.awayFt, outcome, shootout };
}

export function rate(total: number | null, played: number) {
  if (played <= 0 || total == null) return null;
  return total / played;
}

export function qualifies(played: number, minimum: number) {
  return played >= minimum;
}

type Filters = {
  competition: string | null;
  season: string | null;
  countryId: string | null;
  club: string | null;
  national: string | null;
  from: string | null;
  to: string | null;
  side: "home" | "away" | null;
};

function cleanSlug(value: string | null) {
  return value && isCompetitionSlug(value) ? value : null;
}

function cleanSeason(value: string | null) {
  const text = value?.slice(0, 20) ?? "";
  return /^[0-9]{4}(?:\/[0-9]{2,4})?$/.test(text) ? text : null;
}

function cleanDay(value: string | null) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

export function readStatisticsFilters(input: Record<string, string | undefined>): Filters {
  const side = input.side === "home" || input.side === "away" ? input.side : null;
  return {
    competition: cleanSlug(input.competition ?? null),
    season: cleanSeason(input.season ?? null),
    countryId: input.country && isMatchId(input.country) ? input.country : null,
    club: cleanSlug(input.club ?? null),
    national: cleanSlug(input.team ?? null),
    from: cleanDay(input.from ?? null),
    to: cleanDay(input.to ?? null),
    side,
  };
}

function where(filters: Filters) {
  const parts = [sql`m.kickoff_at is not null`];
  if (filters.competition) parts.push(sql`c.slug = ${filters.competition}`);
  if (filters.season) parts.push(sql`se.label = ${filters.season}`);
  if (filters.countryId) parts.push(sql`(c.country_id = ${filters.countryId}::uuid or home.country_id = ${filters.countryId}::uuid or away.country_id = ${filters.countryId}::uuid)`);
  if (filters.club && filters.side === "home") parts.push(sql`home.slug = ${filters.club} and home.team_kind = 'club'`);
  else if (filters.club && filters.side === "away") parts.push(sql`away.slug = ${filters.club} and away.team_kind = 'club'`);
  else if (filters.club) parts.push(sql`((home.slug = ${filters.club} and home.team_kind = 'club') or (away.slug = ${filters.club} and away.team_kind = 'club'))`);
  if (filters.national && filters.side === "home") parts.push(sql`home.slug = ${filters.national} and home.team_kind = 'national'`);
  else if (filters.national && filters.side === "away") parts.push(sql`away.slug = ${filters.national} and away.team_kind = 'national'`);
  else if (filters.national) parts.push(sql`((home.slug = ${filters.national} and home.team_kind = 'national') or (away.slug = ${filters.national} and away.team_kind = 'national'))`);
  if (!filters.club && !filters.national && filters.side === "home") parts.push(sql`true`);
  if (filters.from) parts.push(sql`m.kickoff_at >= ${filters.from}::date`);
  if (filters.to) parts.push(sql`m.kickoff_at < (${filters.to}::date + interval '1 day')`);
  return sql.join(parts, sql` and `);
}

const scoped = (filters: Filters) => sql`
  select m.id, m.status, m.kickoff_at, m.home_team_id, m.away_team_id,
    s.home_score_ft, s.away_score_ft, s.home_score_pen, s.away_score_pen,
    c.id as competition_id, c.slug as competition_slug, c.name as competition_name, c.competition_type,
    se.label as season_label,
    home.slug as home_slug, home.name as home_name, home.team_kind as home_kind,
    away.slug as away_slug, away.name as away_name, away.team_kind as away_kind
  from matches.matches m
  join core.competition_seasons cs on cs.id = m.competition_season_id
  join core.competitions c on c.id = cs.competition_id
  join core.seasons se on se.id = cs.season_id
  join core.teams home on home.id = m.home_team_id
  join core.teams away on away.id = m.away_team_id
  left join matches.match_scores s on s.match_id = m.id
  where ${where(filters)}
`;

type SummaryRow = {
  matches: number;
  finished: number;
  scored: number;
  finished_unscored: number;
  not_played: number;
  goals: number | null;
  home_wins: number;
  away_wins: number;
  draws: number;
  shootouts: number;
  competitions: number;
  seasons: number;
  clubs: number;
  nationals: number;
};

type NamedCount = { label: string; slug: string | null; total: number; scored: number };
type TeamRow = {
  slug: string;
  name: string;
  kind: string;
  played: number;
  wins: number;
  goals_for: number | null;
  goals_against: number | null;
  clean_sheets: number;
  home_played: number;
  home_wins: number;
  away_played: number;
  away_wins: number;
};
type MatchRow = { id: string; label: string; goals: number; competition: string };
type Bucket = { bucket: string; n: number };

function num(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function board(rows: TeamRow[], pick: (row: TeamRow) => number | null, minimum: (row: TeamRow) => boolean) {
  return rows
    .filter(minimum)
    .map((row) => ({ slug: row.slug, name: row.name, kind: row.kind, value: pick(row) }))
    .filter((row): row is { slug: string; name: string; kind: string; value: number } => row.value != null)
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name))
    .slice(0, 8);
}

async function loadStatisticsUncached(filters: Filters) {
  const db = getDb();
  const scope = scoped(filters);
  const sideHome = filters.side === "home";
  const sideAway = filters.side === "away";
  const teamSlug = filters.club ?? filters.national;
  const [summary, competitions, seasons, teams, highest, goals, trend, people, form] = await Promise.all([
    db.execute<SummaryRow>(sql`
      with scoped as (${scope})
      select
        count(*)::int as matches,
        count(*) filter (where status = 'finished')::int as finished,
        count(*) filter (where status = 'finished' and home_score_ft is not null and away_score_ft is not null)::int as scored,
        count(*) filter (where status = 'finished' and (home_score_ft is null or away_score_ft is null))::int as finished_unscored,
        count(*) filter (where status in ('postponed','abandoned','cancelled','suspended'))::int as not_played,
        sum(home_score_ft + away_score_ft) filter (where status = 'finished' and home_score_ft is not null and away_score_ft is not null)::int as goals,
        count(*) filter (where status = 'finished' and home_score_ft > away_score_ft)::int as home_wins,
        count(*) filter (where status = 'finished' and away_score_ft > home_score_ft)::int as away_wins,
        count(*) filter (where status = 'finished' and home_score_ft = away_score_ft and home_score_ft is not null)::int as draws,
        count(*) filter (where home_score_pen is not null or away_score_pen is not null)::int as shootouts,
        count(distinct competition_id)::int as competitions,
        count(distinct season_label)::int as seasons,
        (select count(*)::int from (select home_slug as slug from scoped where home_kind = 'club' union select away_slug from scoped where away_kind = 'club') clubs) as clubs,
        (select count(*)::int from (select home_slug as slug from scoped where home_kind = 'national' union select away_slug from scoped where away_kind = 'national') nationals) as nationals
      from scoped
    `),
    db.execute<NamedCount>(sql`
      with scoped as (${scope})
      select competition_name as label, competition_slug as slug, count(*)::int as total,
        count(*) filter (where status = 'finished' and home_score_ft is not null and away_score_ft is not null)::int as scored
      from scoped group by competition_name, competition_slug order by scored desc, competition_name limit 8
    `),
    db.execute<NamedCount>(sql`
      with scoped as (${scope})
      select season_label as label, season_label as slug, count(*)::int as total,
        count(*) filter (where status = 'finished' and home_score_ft is not null and away_score_ft is not null)::int as scored
      from scoped group by season_label order by season_label desc limit 8
    `),
    db.execute<TeamRow>(sql`
      with scoped as (${scope}),
      sides as (
        select home_slug as slug, home_name as name, home_kind as kind, 'home'::text as side,
          home_score_ft as goals_for, away_score_ft as goals_against, status
        from scoped
        union all
        select away_slug, away_name, away_kind, 'away', away_score_ft, home_score_ft, status from scoped
      )
      select slug, name, kind,
        count(*) filter (where status = 'finished' and goals_for is not null and goals_against is not null ${sideHome ? sql`and side = 'home'` : sideAway ? sql`and side = 'away'` : sql``})::int as played,
        count(*) filter (where status = 'finished' and goals_for > goals_against ${sideHome ? sql`and side = 'home'` : sideAway ? sql`and side = 'away'` : sql``})::int as wins,
        sum(goals_for) filter (where status = 'finished' and goals_for is not null and goals_against is not null ${sideHome ? sql`and side = 'home'` : sideAway ? sql`and side = 'away'` : sql``})::int as goals_for,
        sum(goals_against) filter (where status = 'finished' and goals_for is not null and goals_against is not null ${sideHome ? sql`and side = 'home'` : sideAway ? sql`and side = 'away'` : sql``})::int as goals_against,
        count(*) filter (where status = 'finished' and goals_against = 0 and goals_for is not null ${sideHome ? sql`and side = 'home'` : sideAway ? sql`and side = 'away'` : sql``})::int as clean_sheets,
        count(*) filter (where side = 'home' and status = 'finished' and goals_for is not null and goals_against is not null)::int as home_played,
        count(*) filter (where side = 'home' and status = 'finished' and goals_for > goals_against)::int as home_wins,
        count(*) filter (where side = 'away' and status = 'finished' and goals_for is not null and goals_against is not null)::int as away_played,
        count(*) filter (where side = 'away' and status = 'finished' and goals_for > goals_against)::int as away_wins
      from sides
      group by slug, name, kind
    `),
    db.execute<MatchRow>(sql`
      with scoped as (${scope})
      select id::text, home_name || ' ' || home_score_ft || '–' || away_score_ft || ' ' || away_name as label,
        (home_score_ft + away_score_ft)::int as goals, competition_name as competition
      from scoped
      where status = 'finished' and home_score_ft is not null and away_score_ft is not null
      order by home_score_ft + away_score_ft desc, kickoff_at desc
      limit 5
    `),
    db.execute<Bucket>(sql`
      with scoped as (${scope}),
      scored as (
        select home_score_ft + away_score_ft as g from scoped
        where status = 'finished' and home_score_ft is not null and away_score_ft is not null
      )
      select case when g >= 5 then '5+' else g::text end as bucket, count(*)::int as n
      from scored group by 1
    `),
    db.execute<NamedCount>(sql`
      with scoped as (${scope})
      select season_label as label, null::text as slug, count(*)::int as total,
        coalesce(sum(home_score_ft + away_score_ft) filter (where status = 'finished' and home_score_ft is not null and away_score_ft is not null), 0)::int as scored
      from scoped group by season_label order by season_label
    `),
    db.execute<{ players: number; coaches: number }>(sql`
      select
        (select count(*)::int from statistics.player_season_statistics) as players,
        (select count(*)::int from statistics.coach_season_statistics) as coaches
    `),
    teamSlug ? db.execute<{ id: string; home: string; away: string; home_slug: string; status: string; home_ft: number | null; away_ft: number | null }>(sql`
      with scoped as (${scope})
      select id::text, home_name as home, away_name as away, home_slug, status, home_score_ft as home_ft, away_score_ft as away_ft
      from scoped
      where home_slug = ${teamSlug} or away_slug = ${teamSlug}
      order by kickoff_at desc
      limit 5
    `) : Promise.resolve({ rows: [] as Array<{ id: string; home: string; away: string; home_slug: string; status: string; home_ft: number | null; away_ft: number | null }> }),
  ]);
  const summaryRow = summary.rows[0];
  const teamRows = teams.rows.map((row) => ({
    ...row,
    played: num(row.played),
    wins: num(row.wins),
    goals_for: row.goals_for == null ? null : num(row.goals_for),
    goals_against: row.goals_against == null ? null : num(row.goals_against),
    clean_sheets: num(row.clean_sheets),
    home_played: num(row.home_played),
    home_wins: num(row.home_wins),
    away_played: num(row.away_played),
    away_wins: num(row.away_wins),
  }));
  const scored = num(summaryRow?.scored);
  const goalsTotal = summaryRow?.goals == null ? null : num(summaryRow.goals);
  return {
    summary: {
      matches: num(summaryRow?.matches),
      finished: num(summaryRow?.finished),
      scored,
      finishedUnscored: num(summaryRow?.finished_unscored),
      notPlayed: num(summaryRow?.not_played),
      goals: goalsTotal,
      goalsPerMatch: rate(goalsTotal, scored),
      homeWins: num(summaryRow?.home_wins),
      awayWins: num(summaryRow?.away_wins),
      draws: num(summaryRow?.draws),
      shootouts: num(summaryRow?.shootouts),
      competitions: num(summaryRow?.competitions),
      seasons: num(summaryRow?.seasons),
      clubs: num(summaryRow?.clubs),
      nationals: num(summaryRow?.nationals),
    },
    competitions: competitions.rows.map((row) => ({ label: row.label, slug: row.slug, total: num(row.total), scored: num(row.scored) })),
    seasons: seasons.rows.map((row) => ({ label: row.label, total: num(row.total), scored: num(row.scored) })),
    goals: ["0", "1", "2", "3", "4", "5+"].map((bucket) => ({ bucket, n: num(goals.rows.find((row) => row.bucket === bucket)?.n) })),
    trend: trend.rows.map((row) => ({ label: row.label, matches: num(row.total), goals: num(row.scored), perMatch: null as number | null })),
    highest: highest.rows.map((row) => ({ id: row.id, label: row.label, goals: num(row.goals), competition: row.competition })),
    rankings: {
      goals: board(teamRows, (row) => row.goals_for, (row) => qualifies(row.played, RATE_SAMPLE)),
      conceded: board(teamRows, (row) => { const per = rate(row.goals_against, row.played); return per == null ? null : -per; }, (row) => qualifies(row.played, RATE_SAMPLE)).map((row) => ({ ...row, value: -row.value })),
      perMatch: board(teamRows, (row) => rate(row.goals_for, row.played), (row) => qualifies(row.played, RATE_SAMPLE)),
      cleanSheets: board(teamRows, (row) => row.clean_sheets, (row) => qualifies(row.played, RATE_SAMPLE)),
      wins: board(teamRows, (row) => row.wins, (row) => qualifies(row.played, RATE_SAMPLE)),
      winRate: board(teamRows, (row) => rate(row.wins, row.played), (row) => qualifies(row.played, RATE_SAMPLE)),
      home: board(teamRows, (row) => rate(row.home_wins, row.home_played), (row) => qualifies(row.home_played, SIDE_SAMPLE)),
      away: board(teamRows, (row) => rate(row.away_wins, row.away_played), (row) => qualifies(row.away_played, SIDE_SAMPLE)),
    },
    people: { players: num(people.rows[0]?.players), coaches: num(people.rows[0]?.coaches) },
    form: form.rows.map((row) => {
      const result = regulationResult({ status: row.status, homeFt: row.home_ft, awayFt: row.away_ft });
      const home = row.home_slug === teamSlug;
      const mark = !result.counted || !result.outcome ? null : result.outcome === "draw" ? "D" : (result.outcome === "home") === home ? "W" : "L";
      return { id: row.id, label: `${row.home} ${row.home_ft ?? "–"}–${row.away_ft ?? "–"} ${row.away}`, mark };
    }),
    singleCompetition: Boolean(filters.competition),
  };
}

function fixTrend(rows: Array<{ label: string; matches: number; goals: number; perMatch: number | null }>) {
  return rows.map((row) => ({ ...row, perMatch: rate(row.goals, row.matches) }));
}

const cachedStatistics = unstable_cache(
  async (key: string) => {
    const loaded = await loadStatisticsUncached(JSON.parse(key) as Filters);
    return { ...loaded, trend: fixTrend(loaded.trend) };
  },
  ["statistics-centre-2"],
  { revalidate: 120 },
);

export async function loadStatistics(filters: Filters) {
  return cachedStatistics(JSON.stringify(filters));
}

export async function loadStatisticsOptions() {
  const db = getDb();
  const [competitions, seasons, countries, clubs, nationals] = await Promise.all([
    db.execute<{ slug: string; name: string }>(sql`select slug, name from core.competitions where not is_archived order by name`),
    db.execute<{ label: string }>(sql`select label from core.seasons order by label desc`),
    db.execute<{ id: string; name: string }>(sql`select id::text, name from core.countries order by name`),
    db.execute<{ slug: string; name: string }>(sql`select slug, name from core.teams where team_kind = 'club' and not is_archived order by name`),
    db.execute<{ slug: string; name: string }>(sql`select slug, name from core.teams where team_kind = 'national' and not is_archived order by name`),
  ]);
  return { competitions: competitions.rows, seasons: seasons.rows, countries: countries.rows, clubs: clubs.rows, nationals: nationals.rows };
}
