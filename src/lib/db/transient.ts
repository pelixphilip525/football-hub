const TRANSIENT_CONNECT = /CONNECT_TIMEOUT|fetch failed|before secure TLS connection was established/i;

/** One extra attempt, and only before a query has a database response. */
export function isTransientInfrastructureError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (/28P01|password authentication failed|expected .* to (be|equal)/i.test(message)) return false;
  return TRANSIENT_CONNECT.test(message);
}

export async function retryTransient<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isTransientInfrastructureError(error)) throw error;
    return run();
  }
}
