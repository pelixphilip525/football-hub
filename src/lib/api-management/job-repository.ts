import type { ApiManagementStore, SyncJobRow } from "./store";
import type { Clock } from "./types";
import { systemClock } from "./clock";

export type CreateJobInput = {
  jobKey: string;
  workload: string;
  priority?: number;
  nextRunAt?: Date | null;
  idempotencyKey?: string | null;
  checkpointJson?: Record<string, unknown> | null;
  maxAttempts?: number;
};

/**
 * Persistent job foundations on system.sync_jobs (via store).
 * No background workers started in Phase 4.
 */
export async function createOrUpdateJob(
  store: ApiManagementStore,
  input: CreateJobInput,
): Promise<SyncJobRow> {
  return store.upsertJob({
    jobKey: input.jobKey,
    workload: input.workload,
    priority: input.priority,
    status: "queued",
    nextRunAtMs: input.nextRunAt ? input.nextRunAt.getTime() : null,
    idempotencyKey: input.idempotencyKey,
    checkpointJson: input.checkpointJson,
    maxAttempts: input.maxAttempts,
  });
}

export async function claimNextJob(
  store: ApiManagementStore,
  owner: string,
  opts?: {
    leaseMs?: number;
    workloads?: string[];
    clock?: Clock;
  },
): Promise<SyncJobRow | null> {
  const clock = opts?.clock ?? systemClock;
  return store.claimJob({
    owner,
    nowMs: clock.now().getTime(),
    leaseMs: opts?.leaseMs ?? 60_000,
    workloads: opts?.workloads,
  });
}

export async function completeJob(
  store: ApiManagementStore,
  job: SyncJobRow,
): Promise<void> {
  await store.completeJob(job.id, "completed");
}

export async function failJob(
  store: ApiManagementStore,
  job: SyncJobRow,
  errorMessage: string,
): Promise<void> {
  await store.completeJob(job.id, "failed", errorMessage);
  if (job.retryCount + 1 < job.maxAttempts) {
    await store.upsertJob({
      jobKey: job.jobKey,
      workload: job.workload,
      status: "retry",
      priority: job.priority,
      nextRunAtMs: Date.now() + 5_000 * (job.retryCount + 1),
      idempotencyKey: job.idempotencyKey,
      checkpointJson: job.checkpointJson,
      maxAttempts: job.maxAttempts,
    });
  }
}
