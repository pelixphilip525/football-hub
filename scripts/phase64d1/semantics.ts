/**
 * Provider score semantics for continental matches.
 * Penalty shootout goals are never added to full-time or extra-time scores.
 */

export type ParsedScores = {
  homeFt: number | null;
  awayFt: number | null;
  homeEt: number | null;
  awayEt: number | null;
  homePen: number | null;
  awayPen: number | null;
  /** Regulation score was present and level. */
  regulationDraw: boolean;
  /** Extra time or penalties were present but not safely separable from the match score. */
  ambiguous: boolean;
};

function pair(raw: unknown): [number, number] | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const home = rec.home ?? rec.homeTeam ?? rec[0];
  const away = rec.away ?? rec.awayTeam ?? rec[1];
  if (Array.isArray(raw) && raw.length >= 2) {
    const h = Number(raw[0]);
    const a = Number(raw[1]);
    if (Number.isFinite(h) && Number.isFinite(a)) return [h, a];
    return null;
  }
  const h = Number(home);
  const a = Number(away);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
  return [h, a];
}

function empty(): ParsedScores {
  return {
    homeFt: null,
    awayFt: null,
    homeEt: null,
    awayEt: null,
    homePen: null,
    awayPen: null,
    regulationDraw: false,
    ambiguous: false,
  };
}

/** extraTime is stored only when it is a cumulative score at or above the regulation score. */
function applyEt(out: ParsedScores, et: [number, number] | null) {
  if (!et || out.homeFt == null || out.awayFt == null) {
    if (et) out.ambiguous = true;
    return;
  }
  if (et[0] < out.homeFt || et[1] < out.awayFt) {
    out.ambiguous = true;
    return;
  }
  out.homeEt = et[0];
  out.awayEt = et[1];
}

export function parseFootballDataScore(score: unknown): ParsedScores {
  const out = empty();
  if (!score || typeof score !== "object") return out;
  const rec = score as Record<string, unknown>;
  const duration = String(rec.duration ?? "REGULAR").toUpperCase();
  const regular = pair(rec.regularTime);
  const ftField = pair(rec.fullTime);
  const etPeriod = pair(rec.extraTime);
  const pen = pair(rec.penalties);
  const shootout = duration === "PENALTY_SHOOTOUT";
  const afterExtra = duration === "EXTRA_TIME" || shootout;
  if (!afterExtra) {
    const ft = regular ?? ftField;
    if (ft) {
      out.homeFt = ft[0];
      out.awayFt = ft[1];
      out.regulationDraw = ft[0] === ft[1];
    }
    return out;
  }
  if (!regular) {
    out.ambiguous = true;
    return out;
  }
  out.homeFt = regular[0];
  out.awayFt = regular[1];
  out.regulationDraw = regular[0] === regular[1];
  const et = etPeriod ?? [0, 0];
  out.homeEt = regular[0] + et[0];
  out.awayEt = regular[1] + et[1];
  if (duration === "EXTRA_TIME" && ftField && (ftField[0] !== out.homeEt || ftField[1] !== out.awayEt)) {
    out.homeEt = null;
    out.awayEt = null;
    out.ambiguous = true;
  }
  if (pen) {
    out.homePen = pen[0];
    out.awayPen = pen[1];
  }
  return out;
}

export function parseApiFootballScore(match: unknown): ParsedScores {
  const out = empty();
  if (!match || typeof match !== "object") return out;
  const rec = match as Record<string, unknown>;
  const score = (rec.score ?? {}) as Record<string, unknown>;
  const goals = pair(rec.goals);
  const ft = pair(score.fulltime);
  const et = pair(score.extratime);
  const pen = pair(score.penalty);
  if (ft) {
    out.homeFt = ft[0];
    out.awayFt = ft[1];
    out.regulationDraw = ft[0] === ft[1];
  } else if (goals && !et && !pen) {
    out.homeFt = goals[0];
    out.awayFt = goals[1];
    out.regulationDraw = goals[0] === goals[1];
  } else if (goals && (et || pen)) {
    out.ambiguous = true;
  }
  applyEt(out, et);
  if (pen) {
    out.homePen = pen[0];
    out.awayPen = pen[1];
  }
  return out;
}

export function parseOpenFootballScore(score: unknown): ParsedScores {
  const out = empty();
  if (!score || typeof score !== "object" || Array.isArray(score)) {
    if (typeof score === "string" && score.trim()) out.ambiguous = true;
    return out;
  }
  const rec = score as Record<string, unknown>;
  const ft = pair(rec.ft);
  const et = pair(rec.et);
  const pen = pair(rec.p ?? rec.pen);
  if (ft) {
    out.homeFt = ft[0];
    out.awayFt = ft[1];
    out.regulationDraw = ft[0] === ft[1];
  }
  applyEt(out, et);
  if (pen) {
    out.homePen = pen[0];
    out.awayPen = pen[1];
  }
  return out;
}

export function classifyStage(roundName: string | null | undefined): string {
  const s = (roundName ?? "").toLowerCase().replace(/_/g, " ");
  if (!s) return "unspecified";
  if (s.includes("quarter")) return "quarterfinal";
  if (s.includes("semi")) return "semifinal";
  if (s.includes("round of 16") || s.includes("last 16")) return "round_of_16";
  if (s.includes("playoff") || s.includes("play off")) return "playoff";
  if (s.includes("qualif") || s.includes("preliminary")) return "qualification";
  if (s.includes("group")) return "group";
  if (s.includes("league")) return "league_phase";
  if (s === "final" || s.endsWith(" final") || s.endsWith(", final")) return "final";
  if (s.includes("knockout")) return "knockout";
  return "other";
}

/** Two legs stay distinct when the source fixture id, date, or home team differs. */
export function legIdentity(input: {
  competition: string;
  season: string;
  roundName: string | null;
  home: string;
  away: string;
  date: string;
  externalId: string;
}) {
  return [
    input.competition,
    input.season,
    input.roundName ?? "",
    input.home,
    input.away,
    input.date,
    input.externalId,
  ].join("|");
}

export function seasonLabelFromSpan(startYear: number, kickoffIsos: string[]) {
  const years = kickoffIsos
    .map((iso) => new Date(iso).getUTCFullYear())
    .filter((y) => Number.isFinite(y));
  if (!years.length) return { verified: false as const, reason: "no_kickoffs" };
  const min = Math.min(...years);
  const max = Math.max(...years);
  if (min === startYear && max === startYear + 1) {
    return {
      verified: true as const,
      label: `${min}/${String(max).slice(-2)}`,
      startYear: min,
      endYear: max,
      folder: `${min}-${String(max).slice(-2)}`,
    };
  }
  return { verified: false as const, reason: "span_mismatch", min, max, startYear };
}
