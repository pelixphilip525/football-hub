import { emptyCheckpoint, type CollectionCheckpoint } from "./engine";
import type { MediaLedger } from "../budget";

export type DurableMediaCheckpoint = CollectionCheckpoint & {
  usageDate?: string;
  migratedLocal?: boolean;
  lifetimeRequests?: number;
};

type FailureRow = { id: string; reason: string };
type IdField = { ids: string[]; count: number };

function finite(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function idField(value: unknown, label: string): IdField {
  if (value == null) return { ids: [], count: 0 };
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) throw new Error(`${label}_invalid`);
    return { ids: [], count: value };
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.length === 0)) {
    throw new Error(`${label}_not_iterable`);
  }
  return { ids: value, count: value.length };
}

function failureField(value: unknown, label: string): IdField {
  if (value == null) return { ids: [], count: 0 };
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) throw new Error(`${label}_invalid`);
    return { ids: [], count: value };
  }
  if (!Array.isArray(value)) throw new Error(`${label}_not_iterable`);
  const ids: string[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || typeof (item as FailureRow).id !== "string" || !(item as FailureRow).id) {
      throw new Error(`${label}_not_iterable`);
    }
    ids.push((item as FailureRow).id);
  }
  return { ids, count: ids.length };
}

function failureRows(value: unknown): FailureRow[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => ({ id: (item as FailureRow).id, reason: typeof (item as FailureRow).reason === "string" ? (item as FailureRow).reason : "unspecified" }));
}

function ledgerFrom(value: Record<string, unknown> | null): MediaLedger {
  const source = value?.ledger && typeof value.ledger === "object" ? value.ledger as Record<string, unknown> : value;
  if (!source) return emptyCheckpoint().ledger;
  const requests = finite(source.requests);
  if (requests == null && source.ledger == null && value?.ledger == null) return emptyCheckpoint().ledger;
  if (requests == null) throw new Error("ledger_invalid");
  return {
    requests,
    failed: finite(source.failed) ?? 0,
    retries: finite(source.retries) ?? 0,
    uploads: finite(source.uploads) ?? 0,
    uploadBytes: finite(source.uploadBytes) ?? 0,
  };
}

function assertIds(label: string, left: IdField, right: IdField, ids: string[]) {
  if (ids.length < Math.max(left.count, right.count)) throw new Error(`${label}_ids_missing`);
}

function unionIds(left: IdField, right: IdField) {
  return [...new Set([...left.ids, ...right.ids])];
}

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

function decodeCheckpoint(value: unknown, label: string) {
  let current = value;
  for (let attempt = 0; attempt < 2 && typeof current === "string"; attempt += 1) {
    try {
      current = JSON.parse(current);
    } catch {
      throw new Error(`${label}_checkpoint_invalid`);
    }
  }
  return current;
}

/** Union completed and permanent ids. A count is not a target list and is not added twice. */
export function mergeMediaCheckpoint(local: unknown, durable: unknown, today: string): DurableMediaCheckpoint {
  local = decodeCheckpoint(local, "local");
  durable = decodeCheckpoint(durable, "durable");
  if (durable && typeof durable === "object" && (durable as DurableMediaCheckpoint).migratedLocal === true) {
    const stored = durable as DurableMediaCheckpoint;
    idField(stored.completed, "completed");
    if (!Array.isArray(stored.completed)) throw new Error("completed_ids_missing");
    return resetMediaLedger(stored, today);
  }
  const left = local && typeof local === "object" ? local as Record<string, unknown> : null;
  const right = durable && typeof durable === "object" ? durable as Record<string, unknown> : null;
  if (local != null && left == null) throw new Error("local_checkpoint_invalid");
  if (durable != null && right == null) throw new Error("durable_checkpoint_invalid");
  const completedLeft = idField(left?.completed, "completed");
  const completedRight = idField(right?.completed, "completed");
  const permanentLeft = failureField(left?.permanent, "permanent");
  const permanentRight = failureField(right?.permanent, "permanent");
  const transientLeft = failureField(left?.transient, "transient");
  const transientRight = failureField(right?.transient, "transient");
  const completed = unionIds(completedLeft, completedRight);
  const permanentIds = unionIds(permanentLeft, permanentRight);
  const transientIds = unionIds(transientLeft, transientRight).filter((id) => !completed.includes(id) && !permanentIds.includes(id));
  assertIds("completed", completedLeft, completedRight, completed);
  assertIds("permanent", permanentLeft, permanentRight, permanentIds);
  assertIds("transient", transientLeft, transientRight, transientIds);
  const permanent = [...failureRows(left?.permanent), ...failureRows(right?.permanent)].filter(
    (row, index, all) => all.findIndex((item) => item.id === row.id) === index,
  );
  const transient = [...failureRows(left?.transient), ...failureRows(right?.transient)].filter(
    (row) => transientIds.includes(row.id) && permanent.every((item) => item.id !== row.id),
  );
  const leftLedger = ledgerFrom(left);
  const rightLedger = ledgerFrom(right);
  const requests = Math.max(leftLedger.requests, rightLedger.requests, finite(right?.lifetimeRequests) ?? 0);
  const base = emptyCheckpoint();
  return resetMediaLedger(
    {
      ...base,
      completed,
      permanent,
      transient,
      ledger: {
        requests,
        failed: Math.max(leftLedger.failed, rightLedger.failed),
        retries: Math.max(leftLedger.retries, rightLedger.retries),
        uploads: Math.max(leftLedger.uploads, rightLedger.uploads),
        uploadBytes: Math.max(leftLedger.uploadBytes, rightLedger.uploadBytes),
      },
      usageDate: typeof right?.usageDate === "string" ? right.usageDate : "2026-12-12",
      migratedLocal: true,
      lifetimeRequests: requests,
    },
    today,
  );
}
