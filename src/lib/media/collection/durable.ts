import { emptyCheckpoint, type CollectionCheckpoint } from "./engine";

export type DurableMediaCheckpoint = CollectionCheckpoint & {
  usageDate?: string;
  migratedLocal?: boolean;
  lifetimeRequests?: number;
};

export function resetMediaLedger(checkpoint: DurableMediaCheckpoint, today: string): DurableMediaCheckpoint {
  if (checkpoint.usageDate === today) return checkpoint;
  return {
    ...checkpoint,
    usageDate: today,
    lifetimeRequests: Math.max(checkpoint.lifetimeRequests ?? 0, checkpoint.ledger.requests),
    ledger: {
      requests: 0,
      failed: checkpoint.ledger.failed,
      retries: checkpoint.ledger.retries,
      uploads: 0,
      uploadBytes: 0,
    },
  };
}

/** Union completed and permanent ids. A second call does not add the local request count again. */
export function mergeMediaCheckpoint(
  local: CollectionCheckpoint,
  durable: DurableMediaCheckpoint | null,
  today: string,
): DurableMediaCheckpoint {
  if (durable?.migratedLocal) return resetMediaLedger(durable, today);
  const base = durable ?? emptyCheckpoint();
  const completed = [...new Set([...base.completed, ...local.completed])];
  const seen = new Set(base.permanent.map((row) => row.id));
  const permanent = [...base.permanent];
  for (const row of local.permanent) {
    if (!seen.has(row.id)) permanent.push(row);
  }
  const done = new Set([...completed, ...permanent.map((row) => row.id)]);
  const transient = [...base.transient, ...local.transient].filter(
    (row, index, all) => all.findIndex((item) => item.id === row.id) === index && !done.has(row.id),
  );
  const lifetime = Math.max(base.ledger.requests, local.ledger.requests, durable?.lifetimeRequests ?? 0);
  return resetMediaLedger(
    {
      version: 1,
      completed,
      permanent,
      transient,
      ledger: lifetime === local.ledger.requests ? local.ledger : base.ledger,
      usageDate: durable?.usageDate ?? "2026-12-12",
      migratedLocal: true,
      lifetimeRequests: lifetime,
    },
    today,
  );
}
