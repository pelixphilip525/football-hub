import type { MediaLedger } from "./budget";
import { reserveUpload } from "./budget";

export type StoredObject = { key: string; bytes: number; hash: string };
export type StoredRow = { key: string; entityId: string; hash: string };

export type MediaWorkflowDeps = {
  hasObject: (key: string) => boolean;
  upload: (key: string, bytes: number, hash: string) => void;
  persist: (row: StoredRow) => void;
};

/**
 * Upload first, then persist. A SQL failure keeps the object and does not delete it.
 * A second call with the same key does not upload again.
 */
export function ingestBrandingAsset(input: {
  ledger: MediaLedger;
  key: string;
  bytes: number;
  hash: string;
  entityId: string;
  objects: StoredObject[];
  rows: StoredRow[];
  deps: MediaWorkflowDeps;
}) {
  const existing = input.objects.find((object) => object.key === input.key && object.hash === input.hash);
  const linked = input.rows.find((row) => row.key === input.key && row.entityId === input.entityId);
  if (linked) return { ledger: input.ledger, uploaded: false, persisted: false, unassociated: false };
  let ledger = input.ledger;
  if (!existing) {
    ledger = reserveUpload(ledger, input.bytes);
    input.deps.upload(input.key, input.bytes, input.hash);
    input.objects.push({ key: input.key, bytes: input.bytes, hash: input.hash });
  }
  try {
    input.deps.persist({ key: input.key, entityId: input.entityId, hash: input.hash });
    input.rows.push({ key: input.key, entityId: input.entityId, hash: input.hash });
    return { ledger, uploaded: !existing, persisted: true, unassociated: false };
  } catch {
    return { ledger, uploaded: !existing, persisted: false, unassociated: true };
  }
}
