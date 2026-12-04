import { mayRetryMediaFailure } from "../thumbnail";
import { ingestBrandingAsset, type MediaWorkflowDeps, type StoredObject, type StoredRow } from "../workflow";
import type { MediaLedger } from "../budget";

export const COLLECTION_CATEGORIES = [
  "competitions",
  "clubs",
  "national-teams",
  "flags",
  "players",
  "coaches",
  "stadiums",
  "trophies",
  "history",
] as const;

export type CollectionCategory = (typeof COLLECTION_CATEGORIES)[number];

export type CollectionCheckpoint = {
  version: 1;
  completed: string[];
  permanent: Array<{ id: string; reason: string }>;
  transient: Array<{ id: string; reason: string }>;
  ledger: MediaLedger;
};

export function emptyCheckpoint(): CollectionCheckpoint {
  return {
    version: 1,
    completed: [],
    permanent: [],
    transient: [],
    ledger: { requests: 0, failed: 0, retries: 0, uploads: 0, uploadBytes: 0 },
  };
}

export function selectedCategories(type: string | undefined) {
  if (!type || type === "all") return [...COLLECTION_CATEGORIES];
  if (!(COLLECTION_CATEGORIES as readonly string[]).includes(type)) {
    throw new Error("unknown_media_type");
  }
  return [type as CollectionCategory];
}

export function entityKey(category: string, entityId: string) {
  return `${category}:${entityId}`;
}

export function planCandidates(input: {
  category: string;
  entityIds: string[];
  checkpoint: CollectionCheckpoint;
}) {
  const done = new Set(input.checkpoint.completed);
  const permanent = new Set(input.checkpoint.permanent.map((item) => item.id));
  return input.entityIds.filter((entityId) => {
    const key = entityKey(input.category, entityId);
    return !done.has(key) && !permanent.has(key);
  });
}

export function recordFailure(checkpoint: CollectionCheckpoint, id: string, reason: string) {
  const next = {
    ...checkpoint,
    ledger: { ...checkpoint.ledger, failed: checkpoint.ledger.failed + 1 },
    permanent: checkpoint.permanent.filter((item) => item.id !== id),
    transient: checkpoint.transient.filter((item) => item.id !== id),
  };
  if (mayRetryMediaFailure(reason)) next.transient.push({ id, reason });
  else next.permanent.push({ id, reason });
  return next;
}

export function retryableIds(checkpoint: CollectionCheckpoint) {
  return checkpoint.transient.map((item) => item.id);
}

export function withinBudget(checkpoint: CollectionCheckpoint, limits: { requests: number; uploadBytes: number }) {
  return checkpoint.ledger.requests < limits.requests && checkpoint.ledger.uploadBytes < limits.uploadBytes;
}

export function rememberUpload(input: {
  ledger: MediaLedger;
  key: string;
  bytes: number;
  hash: string;
  entityId: string;
  objects: StoredObject[];
  rows: StoredRow[];
  deps: MediaWorkflowDeps;
}) {
  return ingestBrandingAsset({ ...input, objects: input.objects, rows: input.rows, deps: input.deps });
}
