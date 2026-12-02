import { createHash } from "node:crypto";

const WHITESPACE_RE = /\s+/g;
const PUNCTUATION_RE = /[^\p{L}\p{N}\s]/gu;

export type NormalizedMatchStatus =
  | "scheduled"
  | "live"
  | "finished"
  | "postponed"
  | "suspended"
  | "cancelled"
  | "abandoned"
  | "awarded";

export interface ParsedSeasonLabel {
  startYear: number;
  endYear: number;
  label: string;
}

export interface BuildEventKeyInput {
  provider: string;
  stableId?: string | null;
  eventType?: string;
  minute?: number | null;
  extraMinute?: number | null;
  teamId?: string | null;
  playerId?: string | null;
  subtype?: string | null;
}

function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "");
}

export function normalizeName(value: string | null | undefined): string {
  if (value == null) return "";
  return stripDiacritics(String(value))
    .toLowerCase()
    .replace(PUNCTUATION_RE, " ")
    .replace(WHITESPACE_RE, " ")
    .trim();
}

export function normalizeAliasKey(value: string | null | undefined): string {
  if (value == null) return "";
  return stripDiacritics(String(value))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(WHITESPACE_RE, " ")
    .trim();
}

export function normalizeCountryCode(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = String(value).trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(trimmed)) return null;
  return trimmed;
}

function twoDigitSeasonEndYear(startYear: number, endTwoDigits: number): number {
  const century = Math.floor(startYear / 100) * 100;
  let endYear = century + endTwoDigits;
  if (endTwoDigits < startYear % 100) {
    endYear += 100;
  }
  return endYear;
}

export function parseSeasonLabel(raw: string | null | undefined): ParsedSeasonLabel | null {
  if (raw == null) return null;
  const label = String(raw).trim();
  if (!label) return null;

  const slash = label.match(/^(\d{4})\s*\/\s*(\d{2}|\d{4})$/);
  if (slash) {
    const startYear = Number(slash[1]);
    const endPart = slash[2];
    const endYear =
      endPart.length === 2
        ? twoDigitSeasonEndYear(startYear, Number(endPart))
        : Number(endPart);
    return { startYear, endYear, label: `${startYear}/${endPart.length === 2 ? endPart : endYear}` };
  }

  const dash = label.match(/^(\d{4})\s*[-–]\s*(\d{2}|\d{4})$/);
  if (dash) {
    const startYear = Number(dash[1]);
    const endPart = dash[2];
    const endYear =
      endPart.length === 2
        ? twoDigitSeasonEndYear(startYear, Number(endPart))
        : Number(endPart);
    return { startYear, endYear, label: `${startYear}/${endPart.length === 2 ? endPart : endYear}` };
  }

  const single = label.match(/^(\d{4})$/);
  if (single) {
    const startYear = Number(single[1]);
    return { startYear, endYear: startYear, label: single[1] };
  }

  return null;
}

export function toUtcIso(value: Date | string | number | null | undefined): string | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function nullIfEmpty(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = String(value).trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** Returns null for missing/unknown values; preserves explicit numeric zero. */
export function nullIfUnknownZero(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const t = value.trim().toLowerCase();
    if (t === "" || t === "null" || t === "undefined" || t === "unknown" || t === "n/a" || t === "-") {
      return null;
    }
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

const STATUS_MAP: Record<string, NormalizedMatchStatus> = {
  scheduled: "scheduled",
  not_started: "scheduled",
  timetable: "scheduled",
  ns: "scheduled",
  live: "live",
  in_play: "live",
  "1h": "live",
  "2h": "live",
  et: "live",
  bt: "live",
  p: "live",
  playing: "live",
  halftime: "live",
  ht: "live",
  half_time: "live",
  finished: "finished",
  ft: "finished",
  full_time: "finished",
  match_finished: "finished",
  complete: "finished",
  completed: "finished",
  postponed: "postponed",
  pst: "postponed",
  delayed: "postponed",
  cancelled: "cancelled",
  canceled: "cancelled",
  canc: "cancelled",
  abandoned: "abandoned",
  abd: "abandoned",
  suspended: "suspended",
  awarded: "awarded",
  awarded_win: "awarded",
  walkover: "awarded",
};

export function normalizeMatchStatus(raw: string | null | undefined): NormalizedMatchStatus | null {
  if (raw == null) return null;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return STATUS_MAP[key] ?? null;
}

const POSITION_ALIASES: Record<string, string> = {
  gk: "GK",
  goalkeeper: "GK",
  df: "DF",
  defender: "DF",
  cb: "CB",
  lb: "LB",
  rb: "RB",
  mf: "MF",
  midfielder: "MF",
  cm: "CM",
  dm: "DM",
  am: "AM",
  fw: "FW",
  forward: "FW",
  attacker: "FW",
  attack: "FW",
  offence: "FW",
  offense: "FW",
  defence: "DF",
  defense: "DF",
  midfield: "MF",
  "centre-back": "CB",
  "center-back": "CB",
  "centre_back": "CB",
  "center_back": "CB",
  "left-back": "LB",
  "right-back": "RB",
  st: "ST",
  cf: "CF",
  lw: "LW",
  rw: "RW",
};

export function normalizePosition(raw: string | null | undefined): string | null {
  const cleaned = nullIfEmpty(raw);
  if (!cleaned) return null;
  const key = cleaned.toLowerCase().replace(/\s+/g, "_");
  if (POSITION_ALIASES[key]) return POSITION_ALIASES[key];
  const upper = cleaned.toUpperCase();
  if (/^[A-Z]{1,3}$/.test(upper)) return upper;
  return cleaned;
}

export function normalizeFormation(raw: string | null | undefined): string | null {
  const cleaned = nullIfEmpty(raw);
  if (!cleaned) return null;
  const digits = cleaned.replace(/[^\d]/g, "");
  if (digits.length >= 3 && digits.length <= 5) return digits.split("").join("-");
  return cleaned.replace(/\s+/g, "");
}

function shortHash(parts: string[]): string {
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 16);
}

export function buildEventKey(input: BuildEventKeyInput): string {
  const provider = input.provider.trim().toLowerCase();
  const stableId = nullIfEmpty(input.stableId ?? undefined);
  if (stableId) return `${provider}:${stableId}`;

  const parts = [
    input.eventType ?? "",
    input.minute != null ? String(input.minute) : "",
    input.extraMinute != null ? String(input.extraMinute) : "",
    input.teamId ?? "",
    input.playerId ?? "",
    input.subtype ?? "",
  ];
  return `${provider}:h:${shortHash(parts)}`;
}