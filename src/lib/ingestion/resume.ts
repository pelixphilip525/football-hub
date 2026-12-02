/**
 * Durable checkpoint resume + transient connect-error classification.
 * Used so a final snapshot timeout does not re-run completed club imports.
 */

export function checkpointWorkload(prefix: string, clubKey: string): string {
  return `${prefix}${clubKey}`;
}

/**
 * A failed persist (all rows failed, zero updates) must not skip on resume
 * even if a checkpoint was incorrectly marked completed.
 */
export function shouldCompleteEnrichmentCheckpoint(input: {
  persistFailed: boolean;
  failedCount: number;
  updatedCount: number;
  examinedRows: number;
}): boolean {
  if (input.persistFailed) return false;
  if (input.examinedRows > 0 && input.failedCount === input.examinedRows && input.updatedCount === 0) {
    return false;
  }
  return true;
}

export function shouldSkipCompletedClub(input: {
  completedWorkloads: Iterable<string> | Set<string>;
  clubKey: string;
  prefix: string;
}): boolean {
  const set =
    input.completedWorkloads instanceof Set
      ? input.completedWorkloads
      : new Set(input.completedWorkloads);
  return set.has(checkpointWorkload(input.prefix, input.clubKey));
}

export function isTransientConnectError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.message} ${err.name}` : String(err);
  const code =
    err && typeof err === "object" && "code" in err
      ? String((err as { code?: unknown }).code)
      : "";
  return /CONNECT_TIMEOUT|ECONNRESET|ETIMEDOUT|connection terminated|too many clients|Connection terminated|socket hang up|Authentication timed out|08P01/i.test(
    `${msg} ${code}`,
  );
}

export type WriteRetryDecision =
  | "skip_already_committed"
  | "retry_write"
  | "verify_then_decide"
  | "fail";

/**
 * Unknown commit + timeout: verify durable state before any retry.
 * Never blindly re-run non-idempotent writes.
 */
export function classifyWriteRetry(input: {
  error: unknown;
  durableCheckpointCompleted: boolean;
  durableRowVerified: boolean | null;
}): WriteRetryDecision {
  if (input.durableCheckpointCompleted) return "skip_already_committed";
  if (input.durableRowVerified === true) return "skip_already_committed";
  if (!isTransientConnectError(input.error)) return "fail";
  if (input.durableRowVerified === null) return "verify_then_decide";
  return "retry_write";
}

/**
 * Backup is a separate stage after import. A failed dump/upload must not
 * trigger club re-import.
 */
export function classifyPostImportBackupFailure(input: {
  completedClubCheckpoints: number;
  backupOk: boolean;
}): {
  importDurable: boolean;
  backupRecoverable: boolean;
  retryImport: boolean;
} {
  return {
    importDurable: input.completedClubCheckpoints > 0,
    backupRecoverable: input.backupOk,
    retryImport: false,
  };
}

export async function withReadRetry<T>(input: {
  run: () => Promise<T>;
  reconnect?: () => Promise<void>;
  attempts?: number;
}): Promise<T> {
  const attempts = Math.max(1, input.attempts ?? 3);
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await input.run();
    } catch (e) {
      last = e;
      if (!isTransientConnectError(e) || i === attempts - 1) throw e;
      if (input.reconnect) await input.reconnect();
    }
  }
  throw last;
}
