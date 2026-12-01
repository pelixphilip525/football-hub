import type { EntityKind } from "@/types/canonical";
import type { IngestionEntityKind } from "../source-priority";
import type { ValidationStatus } from "../types";
import {
  DB_MATCH_STATUSES,
  hasNonEmptyLicense,
  isAllowedMediaMime,
  isIsoDateTime,
  isNonNegativeIntOrNull,
  isUuid,
  mapMatchStatusToDb,
  MATCH_EVENT_PERIOD_MINUTES,
  MATCH_SCORE_FIELDS,
} from "./rules";

export {
  DB_MATCH_STATUSES,
  mapMatchStatusToDb,
  type DbMatchStatus,
} from "./rules";

export interface ValidationResult {
  status: ValidationStatus;
  errors: string[];
}

const ENTITY_KINDS: ReadonlySet<string> = new Set([
  "country",
  "region",
  "competition",
  "competition_season",
  "competition_stage",
  "club",
  "national_team",
  "player",
  "coach",
  "stadium",
  "match",
  "match_event",
  "lineup",
  "transfer",
  "media",
  "standing",
  "standing_row",
  "team_match_stats",
  "player_match_stats",
  "squad",
]);

function finish(
  errors: string[],
  incomplete: boolean,
): ValidationResult {
  if (errors.length > 0) {
    return { status: "invalid", errors };
  }
  if (incomplete) {
    return { status: "valid_incomplete", errors: [] };
  }
  return { status: "valid", errors: [] };
}

function validateMatch(record: Record<string, unknown>): ValidationResult {
  const errors: string[] = [];
  let incomplete = false;

  if (record.homeTeamId && record.awayTeamId && record.homeTeamId === record.awayTeamId) {
    errors.push("homeTeamId must differ from awayTeamId");
  }
  if (
    record.homeTeamExternalId &&
    record.awayTeamExternalId &&
    record.homeTeamExternalId === record.awayTeamExternalId
  ) {
    errors.push("home and away external team ids must differ");
  }

  if (typeof record.status === "string") {
    const mapped = mapMatchStatusToDb(record.status);
    if (!mapped || !DB_MATCH_STATUSES.includes(mapped)) {
      errors.push(`Invalid match status: ${record.status}`);
    }
  } else if (record.status != null) {
    errors.push("match.status must be a string when present");
  }

  if ("kickoffAt" in record) {
    if (!isIsoDateTime(record.kickoffAt)) {
      errors.push("kickoffAt must be a valid ISO-8601 datetime or null");
    }
  } else {
    incomplete = true;
  }

  for (const field of MATCH_SCORE_FIELDS) {
    if (field in record && !isNonNegativeIntOrNull(record[field])) {
      errors.push(`${field} must be a non-negative integer or null`);
    }
  }

  if (!record.competitionSeasonId && !record.competitionSeasonExternalId) {
    incomplete = true;
  }
  if (!record.homeTeamId && !record.homeTeamExternalId) incomplete = true;
  if (!record.awayTeamId && !record.awayTeamExternalId) incomplete = true;

  return finish(errors, incomplete);
}

function validateMatchEvent(record: Record<string, unknown>): ValidationResult {
  const errors: string[] = [];
  let incomplete = false;

  if (!record.eventKey || typeof record.eventKey !== "string") {
    errors.push("match_event.eventKey is required");
  }
  if (typeof record.sequence !== "number" || !Number.isInteger(record.sequence)) {
    errors.push("match_event.sequence must be an integer");
  }
  if (!record.eventType || typeof record.eventType !== "string") {
    errors.push("match_event.eventType is required");
  }

  if ("minute" in record && record.minute != null) {
    const m = record.minute;
    if (typeof m !== "number" || !Number.isInteger(m) || m < 0 || m > 130) {
      errors.push("match_event.minute must be an integer between 0 and 130");
    }
  }

  if (typeof record.period === "string") {
    const bounds = MATCH_EVENT_PERIOD_MINUTES[record.period];
    if (!bounds) {
      errors.push(`Unknown match event period: ${record.period}`);
    } else if (typeof record.minute === "number") {
      if (record.minute < bounds.min || record.minute > bounds.max) {
        errors.push(
          `minute ${record.minute} out of range for period ${record.period} (${bounds.min}-${bounds.max})`,
        );
      }
    }
  }

  if (!record.matchId && !record.matchExternalId) incomplete = true;

  return finish(errors, incomplete);
}

function validatePlayer(record: Record<string, unknown>): ValidationResult {
  const errors: string[] = [];
  let incomplete = false;

  if (!record.fullName || typeof record.fullName !== "string") {
    errors.push("player.fullName is required");
  }
  if (!record.displayName || typeof record.displayName !== "string") {
    errors.push("player.displayName is required");
  }
  if (!record.dateOfBirth) incomplete = true;

  return finish(errors, incomplete);
}

function validateClub(record: Record<string, unknown>): ValidationResult {
  const errors: string[] = [];
  let incomplete = false;

  if (!record.name || typeof record.name !== "string") {
    errors.push("club.name is required");
  }
  if (!record.slug || typeof record.slug !== "string") {
    errors.push("club.slug is required");
  }
  if (!record.countryIso2 && !record.countryId) incomplete = true;

  return finish(errors, incomplete);
}

function validateMedia(record: Record<string, unknown>): ValidationResult {
  const errors: string[] = [];
  let incomplete = false;

  if (!record.bucketKind || typeof record.bucketKind !== "string") {
    errors.push("media.bucketKind is required");
  }
  if (!record.mediaCategory || typeof record.mediaCategory !== "string") {
    errors.push("media.mediaCategory is required");
  }

  if ("mimeType" in record && !isAllowedMediaMime(record.mimeType as string)) {
    errors.push(`Unsupported media mimeType: ${String(record.mimeType)}`);
  }

  if ("license" in record && record.license != null && !hasNonEmptyLicense(record.license)) {
    errors.push("media.license must be non-empty when provided");
  }

  if (!record.entityId && !record.entityKind) incomplete = true;

  return finish(errors, incomplete);
}

function validateRequiredIds(
  entityKind: string,
  record: Record<string, unknown>,
): string[] {
  const errors: string[] = [];
  if ("id" in record && record.id != null && !isUuid(record.id)) {
    errors.push(`${entityKind}.id must be a UUID when present`);
  }
  return errors;
}

export function validateCanonical(
  entityKind: EntityKind | IngestionEntityKind,
  record: Record<string, unknown>,
): ValidationResult {
  if (!ENTITY_KINDS.has(entityKind)) {
    return { status: "unsupported", errors: [`Unsupported entity kind: ${entityKind}`] };
  }

  const idErrors = validateRequiredIds(entityKind, record);
  if (idErrors.length > 0) {
    return { status: "invalid", errors: idErrors };
  }

  switch (entityKind) {
    case "match":
      return validateMatch(record);
    case "match_event":
      return validateMatchEvent(record);
    case "player":
      return validatePlayer(record);
    case "club":
    case "national_team":
      return validateClub(record);
    case "media":
      return validateMedia(record);
    default: {
      const errors: string[] = [];
      let incomplete = false;
      if (Object.keys(record).length === 0) {
        errors.push("Record is empty");
      }
      if (!record.providerCode) incomplete = true;
      return finish(errors, incomplete);
    }
  }
}