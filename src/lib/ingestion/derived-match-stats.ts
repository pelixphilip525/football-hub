/**
 * Read-only match-derived statistics. Not official standings.
 * Points use a verified 3/1/0 league rule unless a competition-specific
 * override is supplied. Does not persist.
 * Match goals use the score after extra time when that score is stored,
 * otherwise the regulation score. Penalty shootout goals are not included.
 */
export const DERIVED_MATCH_STATS_SQL = `
with ft as (
  select
    m.id,
    m.competition_season_id,
    m.home_team_id,
    m.away_team_id,
    m.kickoff_at,
    coalesce(s.home_score_et, s.home_score_ft) as home_score_ft,
    coalesce(s.away_score_et, s.away_score_ft) as away_score_ft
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
  | "competition_specific_tiebreakers_not_applied"
  | "split_stage_rules_not_applied"
  | "penalty_shootout_not_counted_as_a_win";

export const CALCULATED_TABLE_WARNINGS: CalculatedTableWarning[] = [
  "not_official_standings",
  "possible_points_deductions_not_applied",
  "awarded_matches_use_recorded_ft_score",
  "incomplete_season_coverage",
  "competition_specific_tiebreakers_not_applied",
  "split_stage_rules_not_applied",
  "penalty_shootout_not_counted_as_a_win",
];

/** Last N finished full-time results for a team. Read-only; not persisted. */
export const DERIVED_RECENT_FORM_SQL = `
with ft as (
  select
    m.id,
    m.kickoff_at,
    m.home_team_id,
    m.away_team_id,
    coalesce(s.home_score_et, s.home_score_ft) as home_score_ft,
    coalesce(s.away_score_et, s.away_score_ft) as away_score_ft,
    case
      when m.home_team_id = $1::uuid and coalesce(s.home_score_et, s.home_score_ft) > coalesce(s.away_score_et, s.away_score_ft) then 'W'
      when m.away_team_id = $1::uuid and coalesce(s.away_score_et, s.away_score_ft) > coalesce(s.home_score_et, s.home_score_ft) then 'W'
      when coalesce(s.home_score_et, s.home_score_ft) = coalesce(s.away_score_et, s.away_score_ft) then 'D'
      else 'L'
    end as result
  from matches.matches m
  join matches.match_scores s on s.match_id = m.id
  where m.status in ('finished', 'awarded')
    and s.home_score_ft is not null
    and s.away_score_ft is not null
    and (m.home_team_id = $1::uuid or m.away_team_id = $1::uuid)
    and ($2::uuid is null or m.competition_season_id = $2::uuid)
)
select id, kickoff_at, result
from ft
order by kickoff_at desc nulls last
limit $3::int
`;

/** Head-to-head between two clubs using finished full-time scores. Read-only. */
export const DERIVED_HEAD_TO_HEAD_SQL = `
select
  m.id,
  m.kickoff_at,
  m.home_team_id,
  m.away_team_id,
  coalesce(s.home_score_et, s.home_score_ft) as home_score_ft,
  coalesce(s.away_score_et, s.away_score_ft) as away_score_ft
from matches.matches m
join matches.match_scores s on s.match_id = m.id
where m.status in ('finished', 'awarded')
  and s.home_score_ft is not null
  and s.away_score_ft is not null
  and (
    (m.home_team_id = $1::uuid and m.away_team_id = $2::uuid)
    or (m.home_team_id = $2::uuid and m.away_team_id = $1::uuid)
  )
order by m.kickoff_at desc nulls last
`;

/** Season-level completed-result summary. Not official standings. */
export const DERIVED_SEASON_SUMMARY_SQL = `
select
  m.competition_season_id,
  count(*)::int as matches_with_ft,
  count(*) filter (where m.status in ('finished', 'awarded'))::int as finished_status,
  count(*) filter (where s.home_score_ft is null or s.away_score_ft is null)::int as missing_ft
from matches.matches m
join matches.match_scores s on s.match_id = m.id
where ($1::uuid is null or m.competition_season_id = $1::uuid)
group by m.competition_season_id
`;
