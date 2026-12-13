import { regulationResult } from "@/lib/football/statistics-centre";
import { isCompetitionSlug } from "@/lib/football/competition-centre";

export type Encounter = {
  id: string;
  kickoff: string | null;
  status: string;
  homeId: string;
  awayId: string;
  homeFt: number | null;
  awayFt: number | null;
  homePen: number | null;
  awayPen: number | null;
  competition: string;
  competitionSlug: string;
  season: string;
};

export function pairSlug(left: string, right: string) {
  return [left, right].sort().join("__vs__");
}

export function parsePairSlug(value: string) {
  const parts = value.split("__vs__");
  if (parts.length !== 2 || parts[0] === parts[1]) return null;
  if (!isCompetitionSlug(parts[0]!) || !isCompetitionSlug(parts[1]!)) return null;
  return { left: parts[0]!, right: parts[1]! };
}

export function summarizeEncounters(teamAId: string, teamBId: string, rows: Encounter[]) {
  let eligible = 0;
  let excluded = 0;
  let shootouts = 0;
  let winsA = 0;
  let winsB = 0;
  let draws = 0;
  let goalsA = 0;
  let goalsB = 0;
  let cleanA = 0;
  let cleanB = 0;
  const home = { playedA: 0, winsA: 0, playedB: 0, winsB: 0 };
  let biggestA: { id: string; margin: number; score: string } | null = null;
  let biggestB: { id: string; margin: number; score: string } | null = null;
  let highest: { id: string; goals: number; score: string } | null = null;
  const competitions = new Map<string, { competition: string; slug: string; season: string; played: number; winsA: number; winsB: number; draws: number; goals: number }>();
  const dates: string[] = [];

  for (const row of rows) {
    if (!((row.homeId === teamAId && row.awayId === teamBId) || (row.homeId === teamBId && row.awayId === teamAId))) continue;
    const result = regulationResult({ status: row.status, homeFt: row.homeFt, awayFt: row.awayFt, homePen: row.homePen, awayPen: row.awayPen });
    if (result.shootout) shootouts += 1;
    if (!result.counted || row.homeFt == null || row.awayFt == null) {
      excluded += 1;
      continue;
    }
    eligible += 1;
    const aHome = row.homeId === teamAId;
    const aGoals = aHome ? row.homeFt : row.awayFt;
    const bGoals = aHome ? row.awayFt : row.homeFt;
    goalsA += aGoals;
    goalsB += bGoals;
    if (bGoals === 0) cleanA += 1;
    if (aGoals === 0) cleanB += 1;
    const aWon = aGoals > bGoals;
    const bWon = bGoals > aGoals;
    if (aWon) winsA += 1;
    else if (bWon) winsB += 1;
    else draws += 1;
    if (aHome) {
      home.playedA += 1;
      if (aWon) home.winsA += 1;
    } else {
      home.playedB += 1;
      if (bWon) home.winsB += 1;
    }
    const marginA = aGoals - bGoals;
    if (marginA > 0 && (biggestA == null || marginA > biggestA.margin)) biggestA = { id: row.id, margin: marginA, score: `${aGoals}–${bGoals}` };
    if (-marginA > 0 && (biggestB == null || -marginA > biggestB.margin)) biggestB = { id: row.id, margin: -marginA, score: `${bGoals}–${aGoals}` };
    const total = aGoals + bGoals;
    if (highest == null || total > highest.goals) highest = { id: row.id, goals: total, score: `${row.homeFt}–${row.awayFt}` };
    const key = `${row.competitionSlug}:${row.season}`;
    const bucket = competitions.get(key) ?? { competition: row.competition, slug: row.competitionSlug, season: row.season, played: 0, winsA: 0, winsB: 0, draws: 0, goals: 0 };
    bucket.played += 1;
    bucket.goals += total;
    if (aWon) bucket.winsA += 1;
    else if (bWon) bucket.winsB += 1;
    else bucket.draws += 1;
    competitions.set(key, bucket);
    if (row.kickoff) dates.push(row.kickoff);
  }

  dates.sort();
  return {
    recorded: rows.length,
    eligible,
    excluded,
    shootouts,
    winsA,
    winsB,
    draws,
    goalsA,
    goalsB,
    goalsPerMatch: eligible === 0 ? null : (goalsA + goalsB) / eligible,
    cleanA,
    cleanB,
    home,
    biggestA,
    biggestB,
    highest,
    competitions: [...competitions.values()].sort((a, b) => b.played - a.played),
    earliest: dates[0]?.slice(0, 10) ?? null,
    latest: dates.at(-1)?.slice(0, 10) ?? null,
  };
}
