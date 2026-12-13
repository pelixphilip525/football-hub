import type { ApiManagementStore, SyncJobRow } from "@/lib/api-management/store";
import { claimNextJob, createOrUpdateJob, failJob } from "@/lib/api-management/job-repository";

export type WorkResult = { checkpoint: Record<string, unknown> };

export async function runCollectionCycle(input: {
  store: ApiManagementStore;
  owner: string;
  nowMs: number;
  quotaOk: boolean;
  storageOk: boolean;
  shuttingDown: boolean;
  workloads?: string[];
  handlers: Record<string, (job: SyncJobRow) => Promise<WorkResult>>;
}) {
  if (input.shuttingDown) return { ok: true as const, executed: false, reason: "shutdown", providerRequests: 0 };
  if (!input.quotaOk) return { ok: true as const, executed: false, reason: "quota_paused", providerRequests: 0 };
  if (!input.storageOk) return { ok: true as const, executed: false, reason: "storage_paused", providerRequests: 0 };
  await input.store.recoverExpiredLeases(input.nowMs);
  const job = await claimNextJob(input.store, input.owner, { clock: { now: () => new Date(input.nowMs), sleep: async () => undefined }, leaseMs: 60_000, workloads: input.workloads });
  if (!job) return { ok: true as const, executed: false, reason: "idle", providerRequests: 0 };
  const handler = input.handlers[job.workload];
  if (!handler) {
    await failJob(input.store, job, "unknown_workload");
    return { ok: false as const, executed: true, reason: "unknown_workload", jobKey: job.jobKey, providerRequests: 0 };
  }
  try {
    const result = await handler(job);
    const providerRequests = Number(result.checkpoint.providerRequests ?? 0);
    if (result.checkpoint.retryEligible === true && result.checkpoint.imported !== true) {
      await input.store.upsertJob({
        jobKey: job.jobKey,
        workload: job.workload,
        status: "queued",
        nextRunAtMs: input.nowMs + 60_000,
        checkpointJson: result.checkpoint,
        maxAttempts: job.maxAttempts,
      });
      return { ok: true as const, executed: true, reason: "requeued", jobKey: job.jobKey, providerRequests };
    }
    if (result.checkpoint.waitingFor) {
      await input.store.upsertJob({
        jobKey: job.jobKey,
        workload: job.workload,
        status: "queued",
        nextRunAtMs: input.nowMs + 60_000,
        checkpointJson: result.checkpoint,
        maxAttempts: job.maxAttempts,
      });
      return { ok: true as const, executed: true, reason: "requeued", jobKey: job.jobKey, providerRequests };
    }
    await input.store.upsertJob({
      jobKey: job.jobKey,
      workload: job.workload,
      status: "completed",
      checkpointJson: result.checkpoint,
      maxAttempts: job.maxAttempts,
    });
    await input.store.completeJob(job.id, "completed");
    return { ok: true as const, executed: true, reason: "completed", jobKey: job.jobKey, providerRequests };
  } catch {
    await failJob(input.store, job, "handler_failed");
    return { ok: false as const, executed: true, reason: "retry_or_failed", jobKey: job.jobKey, providerRequests: 0 };
  }
}

export async function enqueueWorkload(store: ApiManagementStore, workload: string, jobKey: string) {
  return createOrUpdateJob(store, { jobKey, workload, priority: workload === "historical_backfill" ? 200 : 100 });
}

export function retainedOnlyCheckpoint(workload: string): WorkResult {
  return { checkpoint: { workload, providerRequests: 0, productionWrites: false, waitingFor: "retained_payload" } };
}
