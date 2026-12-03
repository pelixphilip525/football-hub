import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import { beforeAll } from "vitest";
import { retryTransientRead, isTransientInfrastructureError } from "../src/lib/db/transient";

const originalFetch = globalThis.fetch.bind(globalThis);

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof Request !== "undefined" && input instanceof Request) return input.method.toUpperCase();
  return "GET";
}

globalThis.fetch = async (input, init) => {
  const run = () => originalFetch(input, init);
  try {
    return await run();
  } catch (error) {
    if (requestMethod(input, init) !== "GET" || !isTransientInfrastructureError(error)) throw error;
    return run();
  }
};

beforeAll(async () => {
  const url = process.env.TEST_DATABASE_DIRECT_URL?.trim();
  if (!url || url.includes("dark-tooth") || url.includes("blue-frog")) return;
  const started = performance.now();
  const sql = postgres(url, { max: 1, connect_timeout: 60, idle_timeout: 5, onnotice: () => undefined });
  let outcome = "ok";
  let attempts = 1;
  try {
    await retryTransientRead(async () => {
      await sql`select 1 as ready`;
    });
  } catch (error) {
    outcome = error instanceof Error ? error.name : "error";
    attempts = 2;
    throw error;
  } finally {
    const elapsedMs = Math.round(performance.now() - started);
    const dir = join(process.cwd(), ".tmp", "phase64d3a");
    await mkdir(dir, { recursive: true }).catch(() => undefined);
    await appendFile(join(dir, "readiness.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), elapsedMs, outcome, attempts, operation: "read" })}\n`).catch(() => undefined);
    await sql.end({ timeout: 5 });
  }
}, 150_000);
