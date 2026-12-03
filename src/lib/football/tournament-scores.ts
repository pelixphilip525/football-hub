/**
 * Score rules for the six senior tournament editions in Phase 6.4D.2B.
 * A missing result stays null. Shootout goals are never added to match goals.
 */

export type StoredScores = {
  homeFt: number | null;
  awayFt: number | null;
  homeEt: number | null;
  awayEt: number | null;
  homePen: number | null;
  awayPen: number | null;
};

export type ScoreAssessment =
  | { ok: true; winnerSide: "home" | "away" | "draw" | null }
  | { ok: false; reason: string };

function both(a: number | null, b: number | null) {
  return a != null && b != null;
}

function incomplete(a: number | null, b: number | null) {
  return (a == null) !== (b == null);
}

export function assessTournamentScores(input: {
  stage: "group" | "knockout";
  scores: StoredScores;
}): ScoreAssessment {
  const scores = input.scores;
  const values = Object.values(scores);
  if (values.some((value) => value != null && (!Number.isInteger(value) || value < 0))) {
    return { ok: false, reason: "negative_or_fractional_score" };
  }
  if (incomplete(scores.homeFt, scores.awayFt)) return { ok: false, reason: "incomplete_regulation_score" };
  if (incomplete(scores.homeEt, scores.awayEt)) return { ok: false, reason: "incomplete_extra_time_score" };
  if (incomplete(scores.homePen, scores.awayPen)) return { ok: false, reason: "incomplete_shootout" };
  const hasEt = both(scores.homeEt, scores.awayEt);
  const hasPen = both(scores.homePen, scores.awayPen);
  const hasFt = both(scores.homeFt, scores.awayFt);
  if (input.stage === "group" && (hasEt || hasPen)) {
    return { ok: false, reason: "group_stage_extra_time_or_shootout" };
  }
  if (hasEt && hasFt && (scores.homeEt! < scores.homeFt! || scores.awayEt! < scores.awayFt!)) {
    return { ok: false, reason: "extra_time_below_regulation" };
  }
  if (hasPen) {
    if (scores.homePen === scores.awayPen) return { ok: false, reason: "tied_shootout" };
    const playingHome = hasEt ? scores.homeEt : scores.homeFt;
    const playingAway = hasEt ? scores.awayEt : scores.awayFt;
    if (playingHome == null || playingAway == null) return { ok: false, reason: "shootout_without_playing_score" };
    if (playingHome !== playingAway) return { ok: false, reason: "shootout_after_untied_score" };
    return { ok: true, winnerSide: scores.homePen! > scores.awayPen! ? "home" : "away" };
  }
  if (hasEt && scores.homeEt !== scores.awayEt) {
    return { ok: true, winnerSide: scores.homeEt! > scores.awayEt! ? "home" : "away" };
  }
  if (hasEt && scores.homeEt === scores.awayEt) {
    return { ok: false, reason: "knockout_tied_without_shootout" };
  }
  if (hasFt && scores.homeFt === scores.awayFt) {
    if (input.stage === "knockout") return { ok: false, reason: "knockout_tied_without_decision" };
    return { ok: true, winnerSide: "draw" };
  }
  if (hasFt) return { ok: true, winnerSide: scores.homeFt! > scores.awayFt! ? "home" : "away" };
  return { ok: true, winnerSide: null };
}
