export const TRANSFER_TYPES = ["permanent", "loan", "free", "loan_return", "other"] as const;
export type TransferType = (typeof TRANSFER_TYPES)[number];
export const TRANSFER_APPROVAL = "OWNER_TRANSFER_COLLECTION_OK";

const TYPE_ALIASES: Record<string, TransferType> = {
  permanent: "permanent",
  transfer: "permanent",
  paid: "permanent",
  loan: "loan",
  loan_out: "loan",
  free: "free",
  free_transfer: "free",
  loan_return: "loan_return",
  return_from_loan: "loan_return",
  back_from_loan: "loan_return",
};

export function normalizeTransferType(value: string | null | undefined): TransferType {
  const key = value?.trim().toLowerCase().replaceAll(" ", "_").replaceAll("-", "_") ?? "";
  return TYPE_ALIASES[key] ?? "other";
}

export function presentFee(input: { amount: number | string | null; currency: string | null; undisclosed?: boolean | null }) {
  if (input.undisclosed) return { label: "Undisclosed", amount: null as number | null, currency: input.currency, comparable: false };
  if (input.amount == null || input.amount === "") return { label: "Not stored", amount: null, currency: null, comparable: false };
  const amount = typeof input.amount === "number" ? input.amount : Number(input.amount);
  if (!Number.isFinite(amount)) return { label: "Not stored", amount: null, currency: null, comparable: false };
  return { label: input.currency ? `${amount.toLocaleString("en-GB")} ${input.currency}` : amount.toLocaleString("en-GB"), amount, currency: input.currency, comparable: Boolean(input.currency) };
}

export function feesAreComparable(currencies: Array<string | null>) {
  const present = currencies.filter((item): item is string => Boolean(item));
  return present.length > 0 && new Set(present).size === 1;
}

export function verificationLabel(confidence: string | null) {
  if (confidence === "confirmed") return "Confirmed";
  if (confidence === "rumour" || confidence === "unconfirmed") return "Rumour";
  return "Not confirmed";
}

export function resolveUniqueIdentity(matches: Array<{ id: string }>) {
  if (matches.length === 1) return { id: matches[0]!.id, reason: "matched" as const };
  if (matches.length > 1) return { id: null, reason: "ambiguous" as const };
  return { id: null, reason: "unresolved" as const };
}

export function transferIdentityKey(input: { playerId: string; fromTeamId: string | null; toTeamId: string | null; effectiveDate: string | null; transferType: string }) {
  return [input.playerId, input.fromTeamId ?? "", input.toTeamId ?? "", input.effectiveDate ?? "", input.transferType].join("|");
}

export function assessTransferApply(env: Record<string, string | undefined>, apply: boolean) {
  if (!apply) return { apply: false, blockers: [] as string[] };
  const blockers: string[] = [];
  if (env.OWNER_TRANSFER_COLLECTION_APPROVAL !== TRANSFER_APPROVAL) blockers.push("approval_required");
  return { apply: blockers.length === 0, blockers };
}

export function buildTransferPlan() {
  return {
    mode: "dry-run" as const,
    provider: "api_football",
    endpoint: "/transfers",
    requests: 0,
    retrieval: false,
    note: "API-Football exposes /transfers. Retrieval and production writes stay off until an explicit approved execution. Squad membership is not a transfer.",
  };
}

export type PlannedTransfer = {
  playerName: string;
  fromName: string | null;
  toName: string | null;
  rawType: string | null;
  effectiveDate: string | null;
  amount: number | null;
  currency: string | null;
  undisclosed: boolean;
  playerMatches: Array<{ id: string }>;
  fromMatches: Array<{ id: string }>;
  toMatches: Array<{ id: string }>;
};

export function reviewTransferCandidates(rows: PlannedTransfer[], existing: Set<string>) {
  return rows.map((row) => {
    const player = resolveUniqueIdentity(row.playerMatches);
    const from = row.fromName ? resolveUniqueIdentity(row.fromMatches) : { id: null, reason: "unresolved" as const };
    const to = row.toName ? resolveUniqueIdentity(row.toMatches) : { id: null, reason: "unresolved" as const };
    const transferType = normalizeTransferType(row.rawType);
    const deferred = player.reason !== "matched" || (row.fromName != null && from.reason === "ambiguous") || (row.toName != null && to.reason === "ambiguous") || !row.effectiveDate;
    const key = player.id ? transferIdentityKey({ playerId: player.id, fromTeamId: from.id, toTeamId: to.id, effectiveDate: row.effectiveDate, transferType }) : null;
    const duplicate = key != null && existing.has(key);
    const fee = presentFee({ amount: row.amount, currency: row.currency, undisclosed: row.undisclosed });
    return { transferType, deferred: deferred || duplicate, duplicate, reason: duplicate ? "duplicate" : deferred ? "identity_or_date" : "ready", fee, inferredFree: false };
  });
}
