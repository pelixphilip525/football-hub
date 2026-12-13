import type postgres from "postgres";
import type { ApiManagementStore } from "@/lib/api-management";
import { planCandidates, withinBudget, type CollectionCheckpoint } from "@/lib/media/collection/engine";
import { mergeMediaCheckpoint, resetMediaLedger, type DurableMediaCheckpoint } from "@/lib/media/collection/durable";
import { runCollection, type CollectDeps, type CollectItem } from "@/lib/media/collection/run";
import { PROPOSED_DAILY_BUDGETS } from "@/lib/workers/collection-policy";

const JOB_KEY = "media:cloud";

export async function readDurableMediaCheckpoint(sql: postgres.Sql) {
  const prior = await sql<{ checkpoint_json: DurableMediaCheckpoint | null }[]>`
    select checkpoint_json from system.sync_jobs where job_key = ${JOB_KEY} limit 1`;
  return prior[0]?.checkpoint_json ?? null;
}

export async function saveDurableMediaCheckpoint(store: ApiManagementStore, checkpoint: DurableMediaCheckpoint) {
  await store.upsertJob({ jobKey: JOB_KEY, workload: "media_discovery", status: "completed", checkpointJson: checkpoint as unknown as Record<string, unknown> });
}

export async function migrateMediaCheckpoint(sql: postgres.Sql, store: ApiManagementStore, local: CollectionCheckpoint, today = new Date().toISOString().slice(0, 10)) {
  const durable = await readDurableMediaCheckpoint(sql);
  const merged = mergeMediaCheckpoint(local, durable, today);
  await saveDurableMediaCheckpoint(store, merged);
  return { completed: merged.completed.length, permanent: merged.permanent.length, lifetimeRequests: merged.lifetimeRequests ?? merged.ledger.requests, migratedLocal: merged.migratedLocal === true };
}

export async function collectOneDurableMedia(input: {
  sql: postgres.Sql;
  store: ApiManagementStore;
  items: CollectItem[];
  deps: CollectDeps;
  gatesOk: boolean;
  storageAllows: boolean;
}) {
  const durable = await readDurableMediaCheckpoint(input.sql);
  if (!durable?.migratedLocal) return { providerRequests: 0, imported: false as const, reason: "media_checkpoint_not_migrated" as const };
  if (!input.gatesOk) return { providerRequests: 0, imported: false as const, reason: "media_permission_blocked" as const };
  if (!input.storageAllows) return { providerRequests: 0, imported: false as const, reason: "storage_restricted" as const };
  const today = new Date().toISOString().slice(0, 10);
  const checkpoint = resetMediaLedger(durable, today);
  const limits = { requests: PROPOSED_DAILY_BUDGETS.media.requests, uploadBytes: PROPOSED_DAILY_BUDGETS.media.bytes };
  if (!withinBudget(checkpoint, limits)) return { providerRequests: 0, imported: false as const, reason: "media_budget_complete" as const };
  const pending = input.items.filter((item) => planCandidates({ category: item.category, entityIds: [item.entityId], checkpoint }).length === 1);
  const item = pending[0];
  if (!item) return { providerRequests: 0, imported: false as const, reason: "no_missing_target" as const };
  const before = checkpoint.ledger.requests;
  const next = await runCollection({ items: [item], checkpoint, limits, deps: input.deps, concurrency: 1 });
  await saveDurableMediaCheckpoint(input.store, { ...next, usageDate: today, migratedLocal: true, lifetimeRequests: (durable.lifetimeRequests ?? before) + (next.ledger.requests - before) });
  return { providerRequests: next.ledger.requests - before, imported: next.completed.includes(`${item.category}:${item.entityId}`), reason: "persisted" as const, category: item.category, entityId: item.entityId };
}
