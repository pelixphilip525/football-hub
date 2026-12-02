/**
 * Frontend-safe data availability contract (Phase 6.3C.4C).
 * Do not render fabricated biography fields or treat missing stats as zero.
 */

export type DataAvailability = "available" | "unavailable" | "unverified" | "not_collected";

export type FieldPresence<T> = {
  availability: DataAvailability;
  value: T | null;
};

export type PlayerProfileDto = {
  id: string;
  displayName: string;
  fullName: string;
  clubObservation: {
    teamId: string;
    teamName: string;
    observedOn: string | null;
    availability: DataAvailability;
  };
  dateOfBirth: FieldPresence<string>;
  ageYears: FieldPresence<number>;
  nationality: FieldPresence<string>;
  placeOfBirth: FieldPresence<string>;
  heightCm: FieldPresence<number>;
  weightKg: FieldPresence<number>;
  preferredFoot: FieldPresence<string>;
  position: FieldPresence<string>;
  shirtNumber: FieldPresence<number>;
  image: { availability: DataAvailability; src: string | null; placeholder: "neutral" };
  seasonMembership: FieldPresence<string>;
};

export type CoachProfileDto = {
  id: string;
  displayName: string;
  appointments: Array<{
    teamId: string;
    role: string;
    startDate: FieldPresence<string>;
    endDate: FieldPresence<string>;
    isVerifiedCurrentManager: boolean;
  }>;
};

export function fieldFromValue<T>(
  value: T | null | undefined,
  availabilityWhenMissing: DataAvailability = "not_collected",
): FieldPresence<T> {
  if (value === null || value === undefined || value === "") {
    return { availability: availabilityWhenMissing, value: null };
  }
  return { availability: "available", value };
}

/** Age only from verified ISO date-of-birth. Never from provider "age". */
export function ageYearsFromDob(dob: string | null | undefined, at = new Date()): FieldPresence<number> {
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
    return { availability: "not_collected", value: null };
  }
  const [y, m, d] = dob.split("-").map(Number);
  let age = at.getUTCFullYear() - y!;
  const md = (at.getUTCMonth() + 1) * 32 + at.getUTCDate();
  const bd = m! * 32 + d!;
  if (md < bd) age -= 1;
  if (age < 12 || age > 60) {
    return { availability: "unverified", value: null };
  }
  return { availability: "available", value: age };
}

/** Numeric zero is a real measurement; missing is not zero. */
export function statisticPresence(value: number | null | undefined): FieldPresence<number> {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return { availability: "not_collected", value: null };
  }
  return { availability: "available", value };
}

export const FRONTEND_MISSING_FIELD_POLICY = {
  name: "always_display_verified_name",
  clubObservation: "display_with_observation_date_when_known",
  position: "omit_when_unavailable",
  nationality: "omit_when_unavailable",
  age: "derive_only_from_verified_dob",
  heightWeight: "omit_when_unavailable",
  shirtNumber: "omit_when_unavailable",
  image: "neutral_placeholder_when_unlicensed_or_missing",
  seasonMembership: "do_not_display_fabricated_season",
  statistics: "never_render_missing_as_zero",
  coachCurrent: "open_historical_appointment_is_not_verified_current_manager",
} as const;
