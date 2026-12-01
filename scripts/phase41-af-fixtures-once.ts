import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import {
  createApiEngine,
  createMemoryStore,
  syncCredentialsFromEnv,
} from "../src/lib/api-management";
import { createApiFootballClient } from "../src/lib/providers/api-football/operations";

let used = 0;
const transport: typeof fetch = async (input, init) => {
  used += 1;
  const res = await fetch(input, init);
  const headers = {
    requestsRemaining: res.headers.get("x-ratelimit-requests-remaining"),
    requestsLimit: res.headers.get("x-ratelimit-requests-limit"),
    minuteRemaining:
      res.headers.get("x-ratelimit-remaining") ||
      res.headers.get("X-RateLimit-Remaining"),
    minuteLimit:
      res.headers.get("x-ratelimit-limit") || res.headers.get("X-RateLimit-Limit"),
  };
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { parseError: true, len: text.length };
  }
  console.log(
    JSON.stringify(
      {
        httpStatus: res.status,
        headers,
        errors: body.errors ?? null,
        results: body.results ?? null,
        get: body.get ?? null,
      },
      null,
      2,
    ),
  );
  return new Response(text, { status: res.status, headers: res.headers });
};

async function main() {
  const store = createMemoryStore();
  await syncCredentialsFromEnv(store);
  const engine = createApiEngine({
    store,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    transport,
  });
  const client = createApiFootballClient(engine);
  const today = new Date().toISOString().slice(0, 10);
  const r = await client.fixtures({ date: today });
  console.log(
    JSON.stringify(
      {
        ok: r.ok,
        message: r.ok ? undefined : r.message,
        used,
        date: today,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
