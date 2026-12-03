export const PHASE65A_LIMITS = {
  requests: 200,
  objects: 200,
  uploadBytes: 50_000_000,
  primarySqlBytes: 2 * 1024 * 1024,
  testSqlBytes: 3 * 1024 * 1024,
  competitions: 17,
  clubs: 100,
  nationalTeams: 66,
  candidates: 183,
} as const;

export type MediaLedger = {
  requests: number;
  failed: number;
  retries: number;
  uploads: number;
  uploadBytes: number;
};

export function emptyLedger(): MediaLedger {
  return { requests: 0, failed: 0, retries: 0, uploads: 0, uploadBytes: 0 };
}

export function reserveRequest(ledger: MediaLedger, failed = false) {
  if (ledger.requests + 1 > PHASE65A_LIMITS.requests) {
    throw new Error("request_budget_exceeded");
  }
  return { ...ledger, requests: ledger.requests + 1, failed: ledger.failed + (failed ? 1 : 0) };
}

export function reserveRetry(ledger: MediaLedger) {
  const next = reserveRequest(ledger, true);
  return { ...next, retries: next.retries + 1 };
}

export function reserveUpload(ledger: MediaLedger, bytes: number) {
  if (bytes <= 0) throw new Error("empty_upload");
  if (ledger.uploads + 1 > PHASE65A_LIMITS.objects) throw new Error("object_budget_exceeded");
  if (ledger.uploadBytes + bytes > PHASE65A_LIMITS.uploadBytes) throw new Error("byte_budget_exceeded");
  return { ...ledger, uploads: ledger.uploads + 1, uploadBytes: ledger.uploadBytes + bytes };
}

export function assertSqlGrowth(input: { before: number; after: number; limit: number }) {
  const growth = input.after - input.before;
  if (growth > input.limit) throw new Error("sql_growth_budget_exceeded");
  return growth;
}
