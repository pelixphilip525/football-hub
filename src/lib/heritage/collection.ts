export const HISTORY_APPROVAL = "OWNER_HISTORY_COLLECTION_OK";

export function assessHistoryApply(env: Record<string, string | undefined>, apply: boolean) {
  if (!apply) return { apply: false, blockers: [] as string[] };
  const blockers = env.OWNER_HISTORY_COLLECTION_APPROVAL === HISTORY_APPROVAL ? [] : ["approval_required"];
  return { apply: blockers.length === 0, blockers };
}

export function buildHistoryPlan() {
  return {
    provider: "api_football",
    endpoint: "/trophies",
    requests: 0,
    retrieval: false,
    note: "API-Football exposes /trophies. A stored appearance is not a legend, an award, a biography, or a trophy.",
  };
}

export function designateLegend(input: { explicit: boolean }) {
  return input.explicit ? "designated" : "not_designated";
}

export function presentAwardWinner(input: { playerId: string | null; teamId: string | null; year: number | null }) {
  return {
    holder: input.playerId ? "player" : input.teamId ? "team" : "not_stored",
    year: input.year,
  };
}
