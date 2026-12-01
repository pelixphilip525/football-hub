import { z } from "zod";

/** Values accepted by `matches.matches.status` CHECK constraint. */
export const DB_MATCH_STATUSES = [
  "scheduled",
  "live",
  "finished",
  "postponed",
  "suspended",
  "abandoned",
  "cancelled",
  "awarded",
] as const;

export type DbMatchStatus = (typeof DB_MATCH_STATUSES)[number];

const CANONICAL_TO_DB_STATUS: Record<string, DbMatchStatus> = {
  scheduled: "scheduled",
  live: "live",
  halftime: "live",
  finished: "finished",
  postponed: "postponed",
  suspended: "suspended",
  abandoned: "abandoned",
  cancelled: "cancelled",
  canceled: "cancelled",
  awarded: "awarded",
};

export function mapMatchStatusToDb(raw: string | null | undefined): DbMatchStatus | null {
  if (raw == null) return null;
  const key = raw.trim().toLowerCase();
  return CANONICAL_TO_DB_STATUS[key] ?? null;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): boolean {
  return typeof value === "string" && UUID_RE.test(value);
}

export function isNonNegativeIntOrNull(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function isIsoDateTime(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value !== "string") return false;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return false;
  return z.string().datetime({ offset: true }).safeParse(value).success;
}

export const MATCH_SCORE_FIELDS = [
  "homeScoreFt",
  "awayScoreFt",
  "homeScoreHt",
  "awayScoreHt",
  "homeScoreEt",
  "awayScoreEt",
  "homeScorePen",
  "awayScorePen",
] as const;

export const MATCH_EVENT_PERIOD_MINUTES: Record<string, { min: number; max: number }> = {
  first_half: { min: 0, max: 45 },
  second_half: { min: 46, max: 90 },
  extra_time: { min: 91, max: 120 },
  penalties: { min: 0, max: 130 },
};

const COMMON_IMAGE_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/svg+xml",
]);

export function isAllowedMediaMime(mime: string | null | undefined): boolean {
  if (mime == null || mime.trim() === "") return true;
  return COMMON_IMAGE_MIME.has(mime.toLowerCase());
}

export function hasNonEmptyLicense(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return typeof value === "string" && value.trim().length > 0;
}