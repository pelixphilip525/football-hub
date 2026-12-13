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
