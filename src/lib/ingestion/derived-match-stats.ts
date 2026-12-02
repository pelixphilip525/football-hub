/**
 * Read-only match-derived statistics. Not official standings.
 * Points use a verified 3/1/0 league rule unless a competition-specific
 * override is supplied. Does not persist.
 */
export const DERIVED_MATCH_STATS_SQL = `
with ft as (
  select
    m.id,
    m.competition_season_id,
    m.home_team_id,
    m.away_team_id,
    m.kickoff_at,
    s.home_score_ft,
    s.away_score_ft
  from matches.matches m
  join matches.match_scores s on s.match_id = m.id
  where m.status in ('finished', 'awarded')
    and s.home_score_ft is not null
    and s.away_score_ft is not null
    and ($1::uuid is null or m.competition_season_id = $1::uuid)
),
team_rows as (
  select
    competition_season_id,
    home_team_id as team_id,
    away_team_id as opponent_id,
    kickoff_at,
    true as is_home,
    home_score_ft as gf,
    away_score_ft as ga,
    case
      when home_score_ft > away_score_ft then 'W'
      when home_score_ft < away_score_ft then 'L'
      else 'D'
    end as result
  from ft
  union all
  select
    competition_season_id,
    away_team_id,
    home_team_id,
    kickoff_at,
    false,
    away_score_ft,
    home_score_ft,
    case
      when away_score_ft > home_score_ft then 'W'
      when away_score_ft < home_score_ft then 'L'
      else 'D'
    end
  from ft
)
select
  team_id,
  competition_season_id,
  count(*)::int as played,
  count(*) filter (where result = 'W')::int as wins,
  count(*) filter (where result = 'D')::int as draws,
  count(*) filter (where result = 'L')::int as losses,
  coalesce(sum(gf), 0)::int as goals_scored,
  coalesce(sum(ga), 0)::int as goals_conceded,
  (coalesce(sum(gf), 0) - coalesce(sum(ga), 0))::int as goal_difference,
  count(*) filter (where is_home)::int as home_played,
  count(*) filter (where is_home and result = 'W')::int as home_wins,
  count(*) filter (where not is_home)::int as away_played,
  count(*) filter (where not is_home and result = 'W')::int as away_wins,
  (
    count(*) filter (where result = 'W') * $2::int
    + count(*) filter (where result = 'D') * $3::int
  )::int as calculated_points
from team_rows
group by team_id, competition_season_id
`;

export const DEFAULT_LEAGUE_POINTS = { win: 3, draw: 1, loss: 0 } as const;

export type CalculatedTableWarning =
  | "not_official_standings"
  | "possible_points_deductions_not_applied"
  | "awarded_matches_use_recorded_ft_score"
  | "incomplete_season_coverage"
  | "competition_specific_tiebreakers_not_applied";

export const CALCULATED_TABLE_WARNINGS: CalculatedTableWarning[] = [
  "not_official_standings",
  "possible_points_deductions_not_applied",
  "awarded_matches_use_recorded_ft_score",
  "incomplete_season_coverage",
  "competition_specific_tiebreakers_not_applied",
];
