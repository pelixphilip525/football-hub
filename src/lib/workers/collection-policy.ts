import { RESULTS_REFRESH_LIMIT } from "@/lib/ingestion/current-season-sync";

/** Proposed daily caps. They do not authorize production HTTP by themselves. */
export const PROPOSED_DAILY_BUDGETS = {
  apiFootball: {
    matchDetails: 32,
    playersSquads: 20,
    coachesTransfers: 10,
    contingency: 8,
    sharedMaximum: 70,
  },
  footballData: { fixturesResults: 16, standings: 8 },
  media: { requests: 100, bytes: 25 * 1024 * 1024 },
} as const;

/** Already approved cloud cap. One request was confirmed on 2026-12-13. */
export const ACTIVE_MATCH_DETAIL_CAP = 8;

export const COLLECTION_BUDGET_APPROVAL = "OWNER_COLLECTION_BUDGET_OK";

export function proposedBudgetsActive(token: string | null | undefined) {
  return token === COLLECTION_BUDGET_APPROVAL;
}

export function nextCollectionRunLabel() {
  return "06:15 UTC daily";
}

export function dailyAttemptCount(
  checkpoint: { usageDate?: string; httpCount?: number; at?: string },
  now = new Date(),
) {
  const today = now.toISOString().slice(0, 10);
  if (checkpoint.usageDate === today) return checkpoint.httpCount ?? 0;
  if (!checkpoint.usageDate && checkpoint.at?.startsWith(today)) return checkpoint.httpCount ?? 0;
  return 0;
}

export function catalogDailyCap(category: "squads" | "coaches" | "transfers" | "teams", approved: boolean) {
  if (!approved) return ACTIVE_MATCH_DETAIL_CAP;
  if (category === "squads") return PROPOSED_DAILY_BUDGETS.apiFootball.playersSquads;
  if (category === "teams") return PROPOSED_DAILY_BUDGETS.apiFootball.contingency;
  return PROPOSED_DAILY_BUDGETS.apiFootball.coachesTransfers;
}

/** One GitHub Actions job is limited to 15 minutes, so a run takes a slice of the daily cap. */
export function runSlice(approved: boolean, resultsReady = false) {
  return {
    matchDetailDaily: approved ? PROPOSED_DAILY_BUDGETS.apiFootball.matchDetails : ACTIVE_MATCH_DETAIL_CAP,
    matchDetailRun: 4,
    footballDataPerRun: resultsReady ? RESULTS_REFRESH_LIMIT : 0,
    mediaPerRun: 0,
    batchRetrieval: false,
  };
}

export function recurringGate(input: {
  budgetToken?: string | null;
  syncToken?: string | null;
  paused: boolean;
  storageAllows: boolean;
  footballDataKey: boolean;
}) {
  const approved = proposedBudgetsActive(input.budgetToken);
  const blockers: string[] = [];
  if (input.paused) blockers.push("paused");
  if (!input.storageAllows) blockers.push("storage_restricted");
  if (input.syncToken !== "OWNER_FOOTBALL_SYNC_PRODUCTION_OK") blockers.push("football_sync_approval_required");
  if (!input.footballDataKey) blockers.push("football_data_key_missing");
  const resultsReady = blockers.length === 0;
  if (!approved) blockers.push("budget_approval_required");
  return { approved, executeFootballData: resultsReady, blockers, slice: runSlice(approved, resultsReady) };
}
