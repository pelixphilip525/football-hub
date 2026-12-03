/**
 * Deterministic parser for the OpenFootball text layouts used by worldcup and euro.
 * Score-looking commentary is not a match. Ambiguous score lines keep the fixture
 * and leave the unverified score null.
 */
import { assessTournamentScores, type StoredScores } from "./tournament-scores";

export type ParsedFixture = {
  line: number;
  stage: "group" | "round_of_16" | "quarterfinal" | "semifinal" | "third_place" | "final";
  stageKind: "group" | "knockout";
  groupCode: string | null;
  roundName: string;
  matchday: number | null;
  date: string | null;
  kickoffAt: string | null;
  kickoffPrecision: "exact" | "date" | "unknown";
  homeName: string;
  awayName: string;
  venue: string | null;
  scores: StoredScores;
  scoreStatus: "verified" | "regulation_unverified" | "deferred";
  deferReason: string | null;
  sourceNote: string | null;
};

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

const SCORE_RE =
  /(?:(\d+)\s*-\s*(\d+)\s+pen\.\s+)?(\d+)\s*-\s*(\d+)(\s+a\.e\.t\.?)?(?:\s*\((\d+)\s*-\s*(\d+)(?:\s*,\s*(\d+)\s*-\s*(\d+))?\))?(?:\s*,\s*(\d+)\s*-\s*(\d+)\s+pen\.)?/;

const DATE_RE = /^(?:mon|tue|wed|thu|fri|sat|sun)?\s*([a-z]+)\s+(\d{1,2})$/i;

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function dateIso(year: number, month: number, day: number) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function headerOffsetMinutes(text: string) {
  const match = text.slice(0, 800).match(/UTC\s*([+-])\s*(\d{1,2})(?::(\d{2}))?/i);
  if (!match) return null;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3] ?? 0));
}

function kickoff(date: string, time: string | null, offsetMinutes: number | null) {
  if (!time || offsetMinutes == null) {
    return { kickoffAt: `${date}T00:00:00.000Z`, kickoffPrecision: "date" as const };
  }
  const [hour, minute] = time.split(":").map(Number);
  const utc = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), hour, minute);
  const instant = new Date(utc - offsetMinutes * 60_000);
  return { kickoffAt: instant.toISOString(), kickoffPrecision: "exact" as const };
}

function stageFromHeading(heading: string): ParsedFixture["stage"] | null {
  const value = heading.toLowerCase();
  if (value.startsWith("group ")) return "group";
  if (value.includes("round of 16")) return "round_of_16";
  if (value.includes("quarter")) return "quarterfinal";
  if (value.includes("semi")) return "semifinal";
  if (value.includes("third")) return "third_place";
  if (value === "final" || value.startsWith("final ")) return "final";
  return null;
}

function minuteExceedsRegulation(text: string) {
  for (const match of text.matchAll(/(\d{1,3})(?:\+\d+)?\s*'/g)) {
    if (Number(match[1]) > 90) return true;
  }
  return false;
}

function emptyScores(): StoredScores {
  return { homeFt: null, awayFt: null, homeEt: null, awayEt: null, homePen: null, awayPen: null };
}

export function parseOpenFootballText(input: {
  text: string;
  calendarYear: number;
  defaultStage: "group" | "knockout";
}): { fixtures: ParsedFixture[]; errors: Array<{ line: number; reason: string }> } {
  const lines = input.text.split(/\r?\n/);
  const fileOffset = headerOffsetMinutes(input.text);
  const fixtures: ParsedFixture[] = [];
  const errors: Array<{ line: number; reason: string }> = [];
  let stage: ParsedFixture["stage"] = input.defaultStage === "group" ? "group" : "round_of_16";
  let groupCode: string | null = null;
  let roundName = input.defaultStage === "group" ? "Group" : "Knockout";
  let matchday: number | null = null;
  let currentDate: string | null = null;
  let lastFixture: ParsedFixture | null = null;

  lines.forEach((raw, index) => {
    const lineNumber = index + 1;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("=")) return;
    const dateMatch = trimmed.match(DATE_RE);
    if (dateMatch && !trimmed.includes("|") && MONTHS[dateMatch[1]!.toLowerCase()]) {
      const month = MONTHS[dateMatch[1]!.slice(0, 3).toLowerCase()] ?? MONTHS[dateMatch[1]!.toLowerCase()];
      currentDate = dateIso(input.calendarYear, month!, Number(dateMatch[2]));
      return;
    }
    if (trimmed.startsWith("▪") || trimmed.startsWith("•")) {
      const heading = trimmed.replace(/^[▪•]\s*/, "").split("|")[0]!.trim();
      const matchdayMatch = heading.match(/matchday\s+(\d+)/i);
      if (matchdayMatch) matchday = Number(matchdayMatch[1]);
      const nextStage = stageFromHeading(heading);
      if (nextStage) {
        stage = nextStage;
        if (nextStage === "group") {
          groupCode = heading.replace(/^group\s+/i, "").trim().slice(0, 1).toUpperCase();
          roundName = `Group ${groupCode}`;
        } else {
          groupCode = null;
          roundName = heading;
        }
      }
      return;
    }
    if (/^group\s+[a-h]\s*\|/i.test(trimmed)) return;
    const inlineDate = trimmed.match(/^(?:(?:mon|tue|wed|thu|fri|sat|sun)\s+)?([a-z]+)\s+(\d{1,2})\s+(?=\d{1,2}:\d{2}\b)/i);
    let parseLine = trimmed;
    if (inlineDate && MONTHS[inlineDate[1]!.toLowerCase()]) {
      currentDate = dateIso(input.calendarYear, MONTHS[inlineDate[1]!.toLowerCase()]!, Number(inlineDate[2]));
      parseLine = trimmed.slice(inlineDate[0].length);
    }
    const directShootout = !/a\.e\.t/i.test(parseLine)
      ? parseLine.match(/(\d+)\s*-\s*(\d+)\s+pens?\.?\s+\((\d+)\s*-\s*(\d+)\)/i)
      : null;
    const score = directShootout ? null : parseLine.match(SCORE_RE);
    if (directShootout && directShootout.index != null) {
      const before = parseLine.slice(0, directShootout.index).replace(/^(?:\d{1,2}:\d{2})(?:\s+UTC\s*[+-]\s*\d{1,2}(?::\d{2})?)?\s*/i, "").trim();
      const after = parseLine.slice(directShootout.index + directShootout[0].length);
      const regulationHome = Number(directShootout[3]);
      const regulationAway = Number(directShootout[4]);
      const scores = emptyScores();
      let scoreStatus: ParsedFixture["scoreStatus"] = "verified";
      let deferReason: string | null = null;
      if (regulationHome === regulationAway) {
        scores.homeFt = regulationHome;
        scores.awayFt = regulationAway;
        scores.homePen = Number(directShootout[1]);
        scores.awayPen = Number(directShootout[2]);
      } else {
        scoreStatus = "deferred";
        deferReason = "direct_shootout_after_untied_score";
      }
      const venue = after.includes("@") ? after.split("@").slice(1).join("@").split("#")[0]!.trim() : null;
      const awayName = after.split("@")[0]!.split("#")[0]!.trim();
      if (!/^[A-Za-zÀ-ÿ]/.test(before) || !/^[A-Za-zÀ-ÿ]/.test(awayName)) {
        errors.push({ line: lineNumber, reason: "team_names_not_found" });
        return;
      }
      const explicitZone = parseLine.match(/(\d{1,2}:\d{2})\s+UTC\s*([+-])\s*(\d{1,2})(?::(\d{2}))?/i);
      const timeMatch = parseLine.match(/(\d{1,2}:\d{2})/);
      const offset = explicitZone
        ? (explicitZone[2] === "-" ? -1 : 1) * (Number(explicitZone[3]) * 60 + Number(explicitZone[4] ?? 0))
        : fileOffset;
      const when = currentDate ? kickoff(currentDate, timeMatch?.[1] ?? null, timeMatch ? offset : null) : { kickoffAt: null, kickoffPrecision: "unknown" as const };
      const stageKind = stage === "group" ? "group" : "knockout";
      const assessment = assessTournamentScores({ stage: stageKind, scores });
      if (!assessment.ok && scoreStatus !== "deferred") {
        scores.homeFt = scores.awayFt = scores.homeEt = scores.awayEt = scores.homePen = scores.awayPen = null;
        scoreStatus = "deferred";
        deferReason = assessment.reason;
      }
      fixtures.push({
        line: lineNumber,
        stage,
        stageKind,
        groupCode: stage === "group" ? groupCode : null,
        roundName: stage === "group" && groupCode ? `Group ${groupCode}` : roundName,
        matchday: stage === "group" ? matchday : null,
        date: currentDate,
        kickoffAt: when.kickoffAt,
        kickoffPrecision: currentDate ? when.kickoffPrecision : "unknown",
        homeName: before,
        awayName,
        venue,
        scores,
        scoreStatus,
        deferReason,
        sourceNote: scoreStatus === "verified" ? "direct_shootout_without_extra_time" : null,
      });
      lastFixture = fixtures[fixtures.length - 1]!;
      return;
    }
    if (!score || score.index == null) {
      const scorerLine = trimmed.startsWith("(") || (trimmed.includes("'") && !trimmed.includes("[") && !trimmed.includes(":"));
      if (lastFixture && scorerLine && minuteExceedsRegulation(trimmed) && lastFixture.scoreStatus !== "deferred") {
        const hadExtraTime = lastFixture.scores.homeEt != null;
        if (!hadExtraTime) {
          lastFixture.scores = emptyScores();
          lastFixture.scoreStatus = "deferred";
          lastFixture.deferReason = "scorer_minute_after_90_without_extra_time_marker";
        }
      }
      return;
    }
    const before = parseLine.slice(0, score.index).replace(/^(?:\d{1,2}:\d{2})(?:\s+\(\d{1,2}:\d{2}\s+UTC\s*[+-]\s*\d{1,2}(?::\d{2})?\))?(?:\s+UTC\s*[+-]\s*\d{1,2}(?::\d{2})?)?\s*/i, "").trim();
    const after = parseLine.slice(score.index + score[0].length);
    const explicitZone = parseLine.match(/\((\d{1,2}:\d{2})\s+UTC\s*([+-])\s*(\d{1,2})(?::(\d{2}))?\)/i);
    const timeMatch = parseLine.match(/(\d{1,2}:\d{2})/);
    const offsetMatch = parseLine.match(/UTC\s*([+-])\s*(\d{1,2})(?::(\d{2}))?/i);
    const offset = explicitZone
      ? (explicitZone[2] === "-" ? -1 : 1) * (Number(explicitZone[3]) * 60 + Number(explicitZone[4] ?? 0))
      : offsetMatch
        ? (offsetMatch[1] === "-" ? -1 : 1) * (Number(offsetMatch[2]) * 60 + Number(offsetMatch[3] ?? 0))
        : fileOffset;
    const kickoffTime = explicitZone?.[1] ?? timeMatch?.[1] ?? null;
    let homeName = before;
    let awayAndVenue = after;
    if (/\sv\s/i.test(before)) {
      const parts = before.split(/\sv\s/i);
      homeName = parts[0]!.trim();
      awayAndVenue = `${parts.slice(1).join(" v ")} ${after}`;
    }
    const venue = awayAndVenue.includes("@") ? awayAndVenue.split("@").slice(1).join("@").split("#")[0]!.trim() : null;
    const awayName = awayAndVenue.split("@")[0]!.split("#")[0]!.trim();
    if (!/^[A-Za-zÀ-ÿ]/.test(homeName) || !/^[A-Za-zÀ-ÿ]/.test(awayName)) {
      errors.push({ line: lineNumber, reason: "team_names_not_found" });
      return;
    }
    const penHome = score[1] != null ? Number(score[1]) : score[10] != null ? Number(score[10]) : null;
    const penAway = score[2] != null ? Number(score[2]) : score[11] != null ? Number(score[11]) : null;
    const mainHome = Number(score[3]);
    const mainAway = Number(score[4]);
    const extraTime = Boolean(score[5]);
    const firstHome = score[6] != null ? Number(score[6]) : null;
    const firstAway = score[7] != null ? Number(score[7]) : null;
    const secondHome = score[8] != null ? Number(score[8]) : null;
    const secondAway = score[9] != null ? Number(score[9]) : null;
    const scores = emptyScores();
    let scoreStatus: ParsedFixture["scoreStatus"] = "verified";
    let deferReason: string | null = null;
    let sourceNote: string | null = null;
    const stageKind = stage === "group" ? "group" : "knockout";
    if (extraTime && secondHome != null && secondAway != null && firstHome != null && firstAway != null) {
      if (secondHome > firstHome || secondAway > firstAway) {
        scoreStatus = "deferred";
        deferReason = "ambiguous_parenthetical_order";
      } else {
        scores.homeFt = firstHome;
        scores.awayFt = firstAway;
        scores.homeEt = mainHome;
        scores.awayEt = mainAway;
        scores.homePen = penHome;
        scores.awayPen = penAway;
      }
    } else if (extraTime && firstHome != null && firstAway != null) {
      if (firstHome > mainHome || firstAway > mainAway) {
        scoreStatus = "deferred";
        deferReason = "ambiguous_parenthetical_order";
      } else {
        scores.homeFt = firstHome;
        scores.awayFt = firstAway;
        scores.homeEt = mainHome;
        scores.awayEt = mainAway;
        scores.homePen = penHome;
        scores.awayPen = penAway;
        sourceNote = "extra_time_with_regulation_parenthetical";
      }
    } else if (extraTime) {
      scores.homeEt = mainHome;
      scores.awayEt = mainAway;
      scores.homePen = penHome;
      scores.awayPen = penAway;
      scoreStatus = "regulation_unverified";
      sourceNote = "extra_time_without_regulation_score";
    } else if (penHome != null && mainHome === mainAway) {
      scores.homeFt = mainHome;
      scores.awayFt = mainAway;
      scores.homePen = penHome;
      scores.awayPen = penAway;
      sourceNote = "direct_shootout_without_extra_time";
    } else if (penHome != null) {
      scoreStatus = "deferred";
      deferReason = "direct_shootout_after_untied_score";
    } else {
      scores.homeFt = mainHome;
      scores.awayFt = mainAway;
      if (firstHome != null && firstAway != null && (firstHome > mainHome || firstAway > mainAway)) {
        scores.homeFt = null;
        scores.awayFt = null;
        scoreStatus = "deferred";
        deferReason = "half_time_above_full_time";
      }
    }
    const assessment = assessTournamentScores({ stage: stageKind, scores });
    if (!assessment.ok && scoreStatus !== "deferred") {
      scores.homeFt = scores.awayFt = scores.homeEt = scores.awayEt = scores.homePen = scores.awayPen = null;
      scoreStatus = "deferred";
      deferReason = assessment.reason;
    }
    const when = currentDate ? kickoff(currentDate, kickoffTime, kickoffTime ? offset : null) : { kickoffAt: null, kickoffPrecision: "unknown" as const };
    const fixture: ParsedFixture = {
      line: lineNumber,
      stage,
      stageKind,
      groupCode: stage === "group" ? groupCode : null,
      roundName: stage === "group" && groupCode ? `Group ${groupCode}` : roundName,
      matchday: stage === "group" ? matchday : null,
      date: currentDate,
      kickoffAt: when.kickoffAt,
      kickoffPrecision: currentDate ? when.kickoffPrecision : "unknown",
      homeName,
      awayName,
      venue,
      scores,
      scoreStatus,
      deferReason,
      sourceNote,
    };
    fixtures.push(fixture);
    lastFixture = fixture;
  });
  return { fixtures, errors };
}
