import { COMPLETED_FOOTBALL_DATA_REQUESTS } from "@/lib/ingestion/current-season-sync";

const WITHOUT_BUDGET = new Set([
  "clubs",
  "national_teams",
  "players",
  "squads",
  "coaches",
  "transfers",
  "historical_backfill",
]);

export function classifyCollectionWorkload(
  workload: string,
  input: { requestId?: string | null; mediaRequests: number },
) {
  if (workload === "events_lineups_statistics") {
    return { outcome: "run" as const, providerRequests: 0, reason: "bounded_match_detail" };
  }
  if (workload === "data_quality") {
    return { outcome: "local" as const, providerRequests: 0, reason: "duplicate_check" };
  }
  if (workload === "current_results" || workload === "official_standings" || workload === "current_fixtures") {
    if (input.requestId && COMPLETED_FOOTBALL_DATA_REQUESTS.includes(input.requestId)) {
      return { outcome: "already_collected" as const, providerRequests: 0, reason: "already_collected" };
    }
    return { outcome: "pending_approval" as const, providerRequests: 0, reason: "rolling_window_pending_approval" };
  }
  if (workload === "media_discovery") {
    return input.mediaRequests >= 100
      ? { outcome: "budget_exhausted" as const, providerRequests: 0, reason: "media_budget_exhausted" }
      : { outcome: "pending_approval" as const, providerRequests: 0, reason: "media_not_run" };
  }
  if (WITHOUT_BUDGET.has(workload)) {
    return { outcome: "budget_exhausted" as const, providerRequests: 0, reason: "no_remaining_approved_budget" };
  }
  return { outcome: "unsupported" as const, providerRequests: 0, reason: "unsupported" };
}
