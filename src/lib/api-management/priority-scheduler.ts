import type { RequestPriority } from "./types";

const RANK: Record<RequestPriority, number> = {
  critical_live: 10,
  live: 10,
  live_events: 20,
  near_live: 25,
  active_match: 30,
  upcoming_fixtures: 40,
  lineups: 50,
  final_verification: 60,
  standings: 70,
  metadata: 80,
  standard: 80,
  historical_backfill: 90,
  backfill: 90,
  optional_enrichment: 100,
  manual: 85,
};

export function priorityRank(priority: RequestPriority): number {
  return RANK[priority] ?? 80;
}

export function comparePriority(a: RequestPriority, b: RequestPriority): number {
  return priorityRank(a) - priorityRank(b);
}

/**
 * Whether a low-priority request may consume remaining daily allowance.
 * Higher-priority work keeps a safety reserve via applySafetyReserve.
 */
export function allowsSafetyReserveBypass(priority: RequestPriority): boolean {
  return priorityRank(priority) <= 30;
}

/** Round-robin among equal priority — foundations only; no continuous polling. */
export function nextFairIndex(counter: number, size: number): number {
  if (size <= 0) return 0;
  return ((counter % size) + size) % size;
}
