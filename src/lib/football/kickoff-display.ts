/**
 * Frontend kickoff display contract.
 * Date-only and midnight-UTC placeholders must not be shown as confirmed kickoff times.
 */
export type KickoffDisplay = {
  isoDate: string | null;
  showTime: boolean;
  confirmedTime: boolean;
  reason: string;
};

function isMidnightUtc(iso: string): boolean {
  const d = new Date(iso);
  return !Number.isNaN(d.getTime()) && d.toISOString().endsWith("T00:00:00.000Z");
}

export function formatMatchKickoff(input: {
  kickoffAt?: string | Date | null;
  kickoffPrecision?: string | null;
}): KickoffDisplay {
  if (!input.kickoffAt) {
    return {
      isoDate: null,
      showTime: false,
      confirmedTime: false,
      reason: "missing_kickoff",
    };
  }
  const iso = input.kickoffAt instanceof Date ? input.kickoffAt.toISOString() : String(input.kickoffAt);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return {
      isoDate: null,
      showTime: false,
      confirmedTime: false,
      reason: "invalid_kickoff",
    };
  }
  const isoDate = d.toISOString().slice(0, 10);
  const precision = input.kickoffPrecision ?? "exact";
  if (precision === "date" || precision === "unknown") {
    return {
      isoDate,
      showTime: false,
      confirmedTime: false,
      reason: precision === "date" ? "date_only_precision" : "unknown_precision",
    };
  }
  if (precision === "exact" && isMidnightUtc(d.toISOString())) {
    return {
      isoDate,
      showTime: false,
      confirmedTime: false,
      reason: "exact_midnight_utc_unconfirmed",
    };
  }
  return {
    isoDate,
    showTime: true,
    confirmedTime: true,
    reason: "verified_exact_time",
  };
}
