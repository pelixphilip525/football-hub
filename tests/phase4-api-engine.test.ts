import { afterEach, describe, expect, it } from "vitest";
import {
  activateCredential,
  allowRequest,
  applySafetyReserve,
  buildRequestIdentity,
  canFallbackTo,
  classifyHttpStatus,
  computeBackoffMs,
  createApiEngine,
  createFakeClock,
  createLocalSingleFlight,
  createMemoryResponseCache,
  createMemoryStore,
  createUsageTracker,
  deactivateCredential,
  getCapability,
  isCapabilityUsable,
  isHostAllowed,
  listFallbackProviders,
  listProviders,
  putCredentialCooldown,
  recordOutcome,
  resetCircuitBreakersForTests,
  reserveQuota,
  sanitizeErrorMessage,
  selectCredential,
  shouldRetry,
  syncCredentialsFromEnv,
  createOrUpdateJob,
  claimNextJob,
  completeJob,
  evaluateApiStorageGate,
  requireProvider,
} from "@/lib/api-management";
import { createApiFootballClient } from "@/lib/providers";
import { createMockJsonTransport } from "@/lib/providers/shared/mock-transport";

afterEach(() => {
  resetCircuitBreakersForTests();
});

describe("Phase 4 provider registry", () => {
  it("registers six core providers with allowlisted hosts", () => {
    const codes = listProviders().map((p) => p.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "api_football",
        "football_data",
        "wikidata",
        "wikimedia_commons",
        "openfootball",
        "statsbomb",
      ]),
    );
    const af = requireProvider("api_football");
    expect(isHostAllowed(af, "evil.example.com")).toBe(false);
    expect(isHostAllowed(af, "v3.football.api-sports.io")).toBe(true);
  });

  it("marks live scores restricted/unknown appropriately", () => {
    expect(getCapability("api_football", "live_scores").status).toBe("restricted");
    expect(isCapabilityUsable("wikidata", "live_scores")).toBe(false);
  });
});

describe("Phase 4 credential sync and selection", () => {
  it("syncs sparse credentials into a shared quota group", async () => {
    const store = createMemoryStore();
    const env = {
      API_FOOTBALL_KEY_01: "secret-a",
      API_FOOTBALL_KEY_07: "secret-b",
      API_FOOTBALL_KEY_03: "   ",
      FOOTBALL_DATA_KEY_01: "fd-secret",
    };
    const sync = await syncCredentialsFromEnv(store, env);
    expect(sync.credentials.length).toBe(3);
    const af = sync.credentials.filter((c) => c.provider === "api_football");
    expect(new Set(af.map((c) => c.quotaGroupId)).size).toBe(1);
    expect(sync.quotaGroups.some((g) => g.sharedAllowance)).toBe(true);
  });

  it("skips duplicate secrets and selects enabled credentials only", async () => {
    const store = createMemoryStore();
    const env = {
      API_FOOTBALL_KEY_01: "same-secret",
      API_FOOTBALL_KEY_02: "same-secret",
    };
    const sync = await syncCredentialsFromEnv(store, env);
    expect(sync.credentials.length).toBe(1);
    await deactivateCredential(store, sync.credentials[0].id);
    const denied = await selectCredential({
      store,
      providerCode: "api_football",
      env,
    });
    expect(denied.ok).toBe(false);
    await activateCredential(store, sync.credentials[0].id);
    const ok = await selectCredential({
      store,
      providerCode: "api_football",
      env,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.secret).toBe("same-secret");
  });

  it("respects cooldown locks", async () => {
    const store = createMemoryStore();
    const clock = createFakeClock();
    const env = { API_FOOTBALL_KEY_01: "s1" };
    const sync = await syncCredentialsFromEnv(store, env);
    const id = sync.credentials[0].id;
    await putCredentialCooldown(
      store,
      id,
      "test",
      clock.now().getTime() + 60_000,
      clock.now().getTime(),
    );
    const result = await selectCredential({
      store,
      providerCode: "api_football",
      env,
      clock,
    });
    expect(result.ok).toBe(false);
  });
});

describe("Phase 4 quota reservation", () => {
  it("enforces shared daily limit atomically", async () => {
    const store = createMemoryStore();
    const clock = createFakeClock();
    const env = {
      API_FOOTBALL_KEY_01: "a",
      API_FOOTBALL_KEY_02: "b",
    };
    const sync = await syncCredentialsFromEnv(store, env);
    const group = sync.quotaGroups.find((g) => g.provider === "api_football")!;
    // Override by creating a tight group via ensure
    const tight = await store.ensureQuotaGroup({
      providerCode: "api_football",
      name: "tight",
      sharedAllowance: true,
      dailyLimit: 2,
      minuteLimit: 100,
      resetTimezone: "UTC",
    });

    const r1 = await reserveQuota({
      store,
      quotaGroup: { ...tight, dailyLimit: 2 },
      requestKey: "k1",
      clock,
    });
    const r2 = await reserveQuota({
      store,
      quotaGroup: { ...tight, dailyLimit: 2 },
      requestKey: "k2",
      clock,
    });
    const r3 = await reserveQuota({
      store,
      quotaGroup: { ...tight, dailyLimit: 2 },
      requestKey: "k3",
      clock,
    });
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(false);
    void group;
  });

  it("is idempotent for the same request key owner", async () => {
    const store = createMemoryStore();
    const clock = createFakeClock();
    const group = await store.ensureQuotaGroup({
      providerCode: "api_football",
      name: "shared-default",
      sharedAllowance: true,
      dailyLimit: 10,
      minuteLimit: 10,
      resetTimezone: "UTC",
    });
    const a = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: "same",
      clock,
      owner: "worker-1",
    });
    const b = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: "same",
      clock,
      owner: "worker-1",
    });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(b.alreadyReserved).toBe(true);
    }
  });

  it("applies safety reserve for low priority", () => {
    expect(applySafetyReserve(100, 0.1)).toBe(90);
  });
});

describe("Phase 4 cache, dedupe, retry, breaker", () => {
  it("caches responses and expires them", () => {
    const cache = createMemoryResponseCache();
    const clock = createFakeClock();
    cache.set("k", { ok: true }, 1000, clock.now().getTime());
    expect(cache.get("k", clock.now().getTime())).toEqual({ ok: true });
    clock.tick(2000);
    expect(cache.get("k", clock.now().getTime())).toBeUndefined();
    expect(cache.stats().misses).toBeGreaterThan(0);
  });

  it("dedupes concurrent in-flight work", async () => {
    const flight = createLocalSingleFlight();
    let runs = 0;
    const task = () =>
      flight.run("x", async () => {
        runs += 1;
        await new Promise((r) => setTimeout(r, 20));
        return 42;
      });
    const [a, b] = await Promise.all([task(), task()]);
    expect(a.value).toBe(42);
    expect(b.value).toBe(42);
    expect(runs).toBe(1);
    expect(a.shared || b.shared).toBe(true);
  });

  it("retries transient classes with backoff", () => {
    expect(shouldRetry("rate_limited", 0)).toBe(true);
    expect(shouldRetry("auth", 0)).toBe(false);
    expect(shouldRetry("timeout", 3)).toBe(false);
    expect(computeBackoffMs(0, undefined, () => 0.5)).toBeGreaterThan(0);
  });

  it("opens circuit after failure threshold", () => {
    const now = Date.now();
    for (let i = 0; i < 5; i += 1) {
      recordOutcome("provider:test", false, "unavailable", now);
    }
    expect(allowRequest("provider:test", now)).toBe(false);
    recordOutcome("provider:test", true, undefined, now);
    expect(allowRequest("provider:test", now)).toBe(true);
  });

  it("does not treat validation 4xx as breaker failure", () => {
    const now = Date.now();
    for (let i = 0; i < 10; i += 1) {
      recordOutcome("provider:val", false, "validation", now);
    }
    expect(allowRequest("provider:val", now)).toBe(true);
  });
});

describe("Phase 4 executor security and engine lifecycle", () => {
  it("redacts secrets from error messages", () => {
    const msg = sanitizeErrorMessage(
      "failed https://api.example.com/v1?api_key=SUPERSECRET&x=1 Authorization: Bearer tok123",
    );
    expect(msg).not.toContain("SUPERSECRET");
    expect(msg).not.toContain("tok123");
  });

  it("classifies HTTP statuses", () => {
    expect(classifyHttpStatus(429).errorClass).toBe("rate_limited");
    expect(classifyHttpStatus(401).retryable).toBe(false);
    expect(classifyHttpStatus(503).retryable).toBe(true);
  });

  it("parses JSON when provider returns text/plain content-type", async () => {
    const store = createMemoryStore();
    await syncCredentialsFromEnv(store, {});
    const transport = createMockJsonTransport([
      {
        match: "competitions.json",
        body: [{ competition_id: 1, season_id: 1 }],
        headers: { "content-type": "text/plain; charset=utf-8" },
      },
    ]);
    // Override mock to force text/plain through real Response path
    const plainTransport: typeof fetch = async () =>
      new Response(JSON.stringify([{ competition_id: 11 }]), {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    const engine = createApiEngine({
      store,
      transport: plainTransport,
      retryPolicy: { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
    });
    const result = await engine.execute({
      provider: "statsbomb",
      operation: "sb_competitions",
      capability: "static_manifest",
      path: "/statsbomb/open-data/master/data/competitions.json",
      skipCache: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Array.isArray(result.data)).toBe(true);
      expect((result.data as Array<{ competition_id: number }>)[0].competition_id).toBe(11);
    }
    void transport;
  });

  it("executes mocked API-Football status through the engine", async () => {
    const store = createMemoryStore();
    const env = { API_FOOTBALL_KEY_01: "mock-key" };
    await syncCredentialsFromEnv(store, env);
    const transport = createMockJsonTransport([
      {
        match: "/status",
        body: { get: "status", results: 1, response: [{ account: { ok: true } }], errors: [] },
        headers: { "x-ratelimit-remaining": "99" },
      },
    ]);
    const engine = createApiEngine({ store, env, transport });
    const client = createApiFootballClient(engine);
    const result = await client.status();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.source.provider).toBe("api_football");
      expect(result.source.cacheHit).toBe(false);
    }
    // second call should hit cache
    const cached = await client.status();
    expect(cached.ok).toBe(true);
    if (cached.ok) expect(cached.source.cacheHit).toBe(true);
  });

  it("returns provider_error when API-Football errors array is non-empty", async () => {
    const store = createMemoryStore();
    const env = { API_FOOTBALL_KEY_01: "mock-key" };
    await syncCredentialsFromEnv(store, env);
    const transport = createMockJsonTransport([
      {
        match: "/status",
        body: { errors: ["Invalid"], response: [] },
      },
    ]);
    const engine = createApiEngine({ store, env, transport });
    const client = createApiFootballClient(engine);
    const result = await client.status();
    expect(result.ok).toBe(false);
  });

  it("builds stable request identities", () => {
    const a = buildRequestIdentity({
      provider: "api_football",
      operation: "teams",
      capability: "teams",
      path: "/teams",
      query: { season: 2024, league: 39 },
    });
    const b = buildRequestIdentity({
      provider: "api_football",
      operation: "teams",
      capability: "teams",
      path: "/teams",
      query: { league: 39, season: 2024 },
    });
    expect(a).toBe(b);
  });
});

describe("Phase 4 fallback, jobs, usage, storage", () => {
  it("lists capability-aware fallbacks and blocks incompatible stats merge", () => {
    const list = listFallbackProviders("standings", ["football_data"]);
    expect(list[0]?.provider).toBe("football_data");
    expect(canFallbackTo("api_football", "football_data", "player_statistics").ok).toBe(
      false,
    );
  });

  it("claims jobs with lease semantics", async () => {
    const store = createMemoryStore();
    const clock = createFakeClock();
    await createOrUpdateJob(store, {
      jobKey: "sync:fixtures:1",
      workload: "fixtures",
      priority: 10,
      maxAttempts: 3,
    });
    const claimed = await claimNextJob(store, "worker-a", { clock, leaseMs: 30_000 });
    expect(claimed?.jobKey).toBe("sync:fixtures:1");
    const second = await claimNextJob(store, "worker-b", { clock, leaseMs: 30_000 });
    expect(second).toBeNull();
    await completeJob(store, claimed!);
  });

  it("aggregates usage without storing secrets", () => {
    const usage = createUsageTracker();
    usage.record({
      provider: "api_football",
      operation: "status",
      ok: true,
      latencyMs: 12,
    });
    const snap = JSON.stringify(usage.snapshot());
    expect(snap).not.toMatch(/api[_-]?key/i);
    expect(usage.snapshot()["api_football::status"]?.successes).toBe(1);
  });

  it("exposes storage gate interface", () => {
    const evalOk = evaluateApiStorageGate(1_000_000, 1_073_741_824);
    expect(evalOk.allowNonessentialIngestion).toBe(true);
    const evalHot = evaluateApiStorageGate(1_000_000_000, 1_073_741_824);
    expect(evalHot.allowNonessentialIngestion).toBe(false);
  });
});
