/**
 * Bridge: ingestion.sync_checkpoints (provider coverage/cursor)
 * vs system.sync_jobs.checkpoint_json (job lease orchestration).
 * Advance sync_checkpoints only after durable persistence succeeds.
 */
import {
  getSyncCheckpoint,
  upsertSyncCheckpoint,
} from "@/lib/db/repositories/ingestion-ops";
import type { CoverageCheckpoint } from "./types";

export type CheckpointAdvanceInput = {
  workload: string;
  provider: string;
  coverage: CoverageCheckpoint;
  cursor?: string | null;
  status?: "running" | "idle" | "completed" | "failed";
};

export async function loadCheckpoint(workload: string, provider: string) {
  return getSyncCheckpoint(workload, provider);
}

export async function advanceCheckpointAfterCommit(input: CheckpointAdvanceInput) {
  const status = input.status ?? "running";
  return upsertSyncCheckpoint({
    workload: input.workload,
    provider: input.provider,
    cursor: input.cursor ?? input.coverage.cursor ?? null,
    status,
    coverage: input.coverage,
    lastSuccessAt: status === "completed" ? new Date() : null,
  });
}

export function mergeCoverage(
  previous: CoverageCheckpoint | null | undefined,
  next: CoverageCheckpoint,
): CoverageCheckpoint {
  return {
    ...(previous ?? {}),
    ...next,
  };
}

export function jobOrchestrationCheckpoint(input: {
  coverage?: CoverageCheckpoint;
  maxAttempts?: number;
  resumeToken?: string;
}): Record<string, unknown> {
  return {
    ...(input.coverage ?? {}),
    ...(input.maxAttempts != null ? { maxAttempts: input.maxAttempts } : {}),
    ...(input.resumeToken != null ? { resumeToken: input.resumeToken } : {}),
  };
}
