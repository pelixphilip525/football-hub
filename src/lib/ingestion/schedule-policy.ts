export const SCHEDULE_WORKLOADS = [
  "current_fixtures",
  "current_results",
  "official_standings",
  "squads",
  "historical_backfill",
  "events_lineups_statistics",
  "transfers",
  "media_discovery",
  "news",
  "data_quality",
] as const;

export function scheduleTick(input: { production: boolean; activationToken: string | null; enabledCount: number }) {
  if (input.production && input.activationToken !== "OWNER_SCHEDULER_ACTIVATION_OK") {
    return { ok: true as const, executed: false, enabledCount: input.enabledCount, reason: "production_scheduler_disabled" as const };
  }
  if (input.enabledCount < 1) {
    return { ok: true as const, executed: false, enabledCount: input.enabledCount, reason: input.production ? "no_enabled_schedules" as const : "test_ready" as const };
  }
  return { ok: true as const, executed: true, enabledCount: input.enabledCount, reason: "schedules_due" as const };
}
