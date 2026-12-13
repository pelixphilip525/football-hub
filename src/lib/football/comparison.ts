import { regulationResult, rate } from "@/lib/football/statistics-centre";
import type { Encounter } from "@/lib/football/head-to-head";

export const COMPARISON_KINDS = ["player", "club", "national", "coach", "stadium"] as const;
export type ComparisonKind = (typeof COMPARISON_KINDS)[number];

export function comparisonKind(value: string): ComparisonKind | null {
  return COMPARISON_KINDS.includes(value as ComparisonKind) ? value as ComparisonKind : null;
}

export function shown(value: string | number | null | undefined) {
  if (value == null || value === "") return "Not stored";
  return String(value);
}

export function assignRanks<T extends { value: number; name: string }>(rows: T[], better: "higher" | "lower" = "higher") {
  const sorted = [...rows].sort((a, b) => (better === "lower" ? a.value - b.value : b.value - a.value) || a.name.localeCompare(b.name));
  let rank = 0;
  let previous: number | null = null;
  return sorted.map((row, index) => {
    if (previous == null || row.value !== previous) rank = index + 1;
    previous = row.value;
    return { ...row, rank };
  });
}

export function summarizeTeamRecord(teamId: string, rows: Encounter[]) {
  let eligible = 0;
  let excluded = 0;
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;
  let clean = 0;
  let homePlayed = 0;
  let homeWins = 0;
  let awayPlayed = 0;
  let awayWins = 0;
  const dates: string[] = [];
  const form: string[] = [];
  for (const row of rows) {
    const home = row.homeId === teamId;
    if (!home && row.awayId !== teamId) continue;
    const result = regulationResult({ status: row.status, homeFt: row.homeFt, awayFt: row.awayFt, homePen: row.homePen, awayPen: row.awayPen });
    if (!result.counted || row.homeFt == null || row.awayFt == null) {
      excluded += 1;
      continue;
    }
    eligible += 1;
    const scoredFor = home ? row.homeFt : row.awayFt;
    const scoredAgainst = home ? row.awayFt : row.homeFt;
    goalsFor += scoredFor;
    goalsAgainst += scoredAgainst;
    if (scoredAgainst === 0) clean += 1;
    const won = scoredFor > scoredAgainst;
    const drew = scoredFor === scoredAgainst;
    if (won) wins += 1;
    else if (drew) draws += 1;
    else losses += 1;
    if (home) {
      homePlayed += 1;
      if (won) homeWins += 1;
    } else {
      awayPlayed += 1;
      if (won) awayWins += 1;
    }
    if (row.kickoff) dates.push(row.kickoff);
    if (form.length < 5) form.push(drew ? "D" : won ? "W" : "L");
  }
  dates.sort();
  return {
    eligible,
    excluded,
    wins,
    draws,
    losses,
    goalsFor,
    goalsAgainst,
    perMatch: rate(goalsFor, eligible),
    concededPerMatch: rate(goalsAgainst, eligible),
    clean,
    winRate: rate(wins, eligible),
    homePlayed,
    homeWins,
    awayPlayed,
    awayWins,
    earliest: dates[0]?.slice(0, 10) ?? null,
    latest: dates.at(-1)?.slice(0, 10) ?? null,
    form,
  };
}
