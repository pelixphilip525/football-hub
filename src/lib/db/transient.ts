const TRANSIENT_CONNECT = /CONNECT_TIMEOUT|fetch failed|before secure TLS connection was established/i;

/** One extra attempt, and only before a query has a database response. */
export function isTransientInfrastructureError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (/28P01|password authentication failed|expected .* to (be|equal)/i.test(message)) return false;
  return TRANSIENT_CONNECT.test(message);
}

export type RetryOperation = "read" | "write" | "transaction";

/** A write or transaction is not replayed after a dropped connection. The server may already have committed. */
export function retryAllowed(operation: RetryOperation, error: unknown): boolean {
  return operation === "read" && isTransientInfrastructureError(error);
}

export async function retryTransientRead<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!retryAllowed("read", error)) throw error;
    return run();
  }
}
