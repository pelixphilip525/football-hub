import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type postgres from "postgres";
import {
  createMemoryStore,
  resetCircuitBreakersForTests,
  type ApiManagementStore,
  type HttpTransport,
} from "@/lib/api-management";
import { createMockJsonTransport } from "@/lib/providers/shared/mock-transport";
import { footballDataRequestSatisfied } from "@/lib/ingestion/current-season-sync";
import { dailyAttemptCount, proposedBudgetsActive, recurringGate } from "@/lib/workers/collection-policy";
import { classifyCollectionWorkload } from "@/lib/workers/workload-plan";
import {
  collectOneMappedFixtureEvents,
  isFreePlanEventsKickoff,
  normalizeFixtureId,
} from "@/lib/workers/bounded-events";

const persist = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ingestion/persistence/resolved-fixture", () => ({
  persistResolvedFixture: (...args: unknown[]) => persist(...args),
}));

type Checkpoint = { collectedIds?: string[]; chargedIds?: string[] };
type Row = { external_id: string; kickoff_at: string | null };

function scriptSql(state: { checkpoint: Checkpoint | null; rows: Row[] }) {
  return ((strings: TemplateStringsArray) => {
    const query = strings.join(" ");
    if (query.includes("sync_jobs")) {
      return Promise.resolve(state.checkpoint ? [{ checkpoint_json: state.checkpoint }] : []);
    }
    if (query.includes("external_id")) return Promise.resolve(state.rows);
    return Promise.resolve([]);
  }) as unknown as postgres.Sql;
}

async function seed(store: ApiManagementStore, dailyLimit = 100) {
  const group = await store.ensureQuotaGroup({
    providerCode: "api_football",
    name: "shared-default",
    sharedAllowance: true,
    dailyLimit,
    minuteLimit: 10,
    resetTimezone: "UTC",
  });
  await store.upsertCredentialRef({
    providerCode: "api_football",
    secretEnvVar: "API_FOOTBALL_KEY_01",
    quotaGroupId: group.id,
    isEnabled: true,
    health: "healthy",
  });
  return group;
}

function eventsTransport(status = 200, body: unknown = { results: 1, response: [{ type: "Goal" }] }) {
  const urls: string[] = [];
  const headers: string[] = [];
  const inner = createMockJsonTransport([{ match: "/fixtures/events", status, body }]);
  const transport: HttpTransport = async (input, init) => {
    urls.push(String(input));
    const header = new Headers(init?.headers).get("x-apisports-key");
    if (header) headers.push(header);
    return inner(input, init);
  };
  return { transport, urls, headers };
}

afterEach(() => {
  resetCircuitBreakersForTests();
});

beforeEach(() => {
  persist.mockReset();
  persist.mockResolvedValue({ imported: true, reason: "persisted", matchId: "m1", written: { deleted: 0 }, deleted: 0 });
});

describe("cloud fixture event collection", () => {
  it("normalizes a prefixed fixture id", () => {
    expect(normalizeFixtureId("af:931906")).toBe(931906);
    expect(normalizeFixtureId("931906")).toBe(931906);
    expect(normalizeFixtureId("af:nope")).toBeNull();
    expect(isFreePlanEventsKickoff("2022-08-25 16:05:00+00")).toBe(true);
    expect(isFreePlanEventsKickoff("2025-08-01 00:00:00+00")).toBe(false);
  });

  it("does not call the provider when the credential value is missing", async () => {
    const store = createMemoryStore();
    await seed(store);
    const { transport, urls } = eventsTransport();
    const result = await collectOneMappedFixtureEvents(scriptSql({ checkpoint: null, rows: [] }), store, {
      env: { API_FOOTBALL_KEY_01: "   " },
      transport,
    });
    expect(result.providerRequests).toBe(0);
    expect(result.reason).toBe("api_football_secret_unavailable");
    expect(result.diagnostic?.credentialAvailable).toBe(false);
    expect(result.diagnostic?.credentialEnvVar).toBe("API_FOOTBALL_KEY_01");
    expect(result.diagnostic?.quotaReserved).toBe(false);
    expect(urls).toEqual([]);
  });

  it("reports an invalid credential without logging the key", async () => {
    const store = createMemoryStore();
    await seed(store);
    const { transport, urls, headers } = eventsTransport(401, { message: "invalid" });
    const result = await collectOneMappedFixtureEvents(
      scriptSql({ checkpoint: null, rows: [{ external_id: "af:931906", kickoff_at: "2022-08-25 16:05:00+00" }] }),
      store,
      { env: { API_FOOTBALL_KEY_01: "secret-value" }, transport },
    );
    expect(result.providerRequests).toBe(1);
    expect(result.imported).toBe(false);
    expect(result.reason).toBe("invalid_credentials");
    expect(result.diagnostic).toMatchObject({
      provider: "api_football",
      endpoint: "/fixtures/events",
      fixtureId: 931906,
      httpStatus: 401,
      errorCategory: "auth",
      credentialAvailable: true,
      credentialEnvVar: "API_FOOTBALL_KEY_01",
      quotaReserved: true,
      retryEligible: false,
    });
    expect(urls[0]).toContain("fixture=931906");
    expect(urls[0]).not.toContain("af:");
    expect(headers).toEqual(["secret-value"]);
    expect(JSON.stringify(result)).not.toContain("secret-value");
    expect(persist).not.toHaveBeenCalled();
  });

  it("skips a restricted season without a provider request", async () => {
    const store = createMemoryStore();
    await seed(store);
    const { transport, urls } = eventsTransport();
    const result = await collectOneMappedFixtureEvents(
      scriptSql({ checkpoint: null, rows: [{ external_id: "af:1", kickoff_at: "2026-08-21 00:00:00+00" }] }),
      store,
      { env: { API_FOOTBALL_KEY_01: "secret-value" }, transport },
    );
    expect(result.providerRequests).toBe(0);
    expect(result.reason).toBe("restricted_season");
    expect(result.diagnostic?.quotaReserved).toBe(false);
    expect(urls).toEqual([]);
  });

  it("stops when the durable quota group is exhausted", async () => {
    const store = createMemoryStore();
    await seed(store, 0);
    const { transport, urls } = eventsTransport();
    const result = await collectOneMappedFixtureEvents(
      scriptSql({ checkpoint: null, rows: [{ external_id: "af:931906", kickoff_at: "2022-08-25 16:05:00+00" }] }),
      store,
      { env: { API_FOOTBALL_KEY_01: "secret-value" }, transport },
    );
    expect(result.providerRequests).toBe(0);
    expect(result.reason).toBe("provider_quota_exhausted");
    expect(result.diagnostic?.errorCategory).toBe("quota_exhausted");
    expect(result.diagnostic?.quotaReserved).toBe(false);
    expect(result.diagnostic?.retryEligible).toBe(false);
    expect(urls).toEqual([]);
  });

  it("records a provider error payload without persisting events", async () => {
    const store = createMemoryStore();
    await seed(store);
    const { transport } = eventsTransport(200, { errors: { plan: "restricted" }, response: [] });
    const result = await collectOneMappedFixtureEvents(
      scriptSql({ checkpoint: null, rows: [{ external_id: "af:931906", kickoff_at: "2022-08-25 16:05:00+00" }] }),
      store,
      { env: { API_FOOTBALL_KEY_01: "secret-value" }, transport },
    );
    expect(result.providerRequests).toBe(1);
    expect(result.reason).toBe("provider_response_error");
    expect(result.diagnostic?.errorCategory).toBe("provider_error");
    expect(result.diagnostic?.quotaReserved).toBe(true);
    expect(result.diagnostic?.retryEligible).toBe(false);
    expect(persist).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("secret-value");
  });

  it("persists events for a prefixed fixture id", async () => {
    const store = createMemoryStore();
    await seed(store);
    const { transport, urls } = eventsTransport();
    const result = await collectOneMappedFixtureEvents(
      scriptSql({ checkpoint: null, rows: [{ external_id: "af:931906", kickoff_at: "2022-08-25 16:05:00+00" }] }),
      store,
      { env: { API_FOOTBALL_KEY_01: "secret-value" }, transport },
    );
    expect(result.imported).toBe(true);
    expect(result.providerRequests).toBe(1);
    expect(result.diagnostic?.fixtureId).toBe(931906);
    expect(urls[0]).toContain("/fixtures/events");
    expect(urls[0]).toContain("fixture=931906");
    expect(persist).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ fixtureExternalId: "af:931906" }));
    expect(JSON.stringify(result)).not.toContain("secret-value");
  });

  it("keeps a transient HTTP failure retryable and uncollected", async () => {
    const store = createMemoryStore();
    await seed(store);
    const writes: Array<Record<string, unknown>> = [];
    const original = store.upsertJob.bind(store);
    store.upsertJob = async (input) => {
      writes.push((input.checkpointJson ?? {}) as Record<string, unknown>);
      return original(input);
    };
    const { transport } = eventsTransport(503, { message: "unavailable" });
    const result = await collectOneMappedFixtureEvents(
      scriptSql({ checkpoint: null, rows: [{ external_id: "af:931906", kickoff_at: "2022-08-25 16:05:00+00" }] }),
      store,
      { env: { API_FOOTBALL_KEY_01: "secret-value" }, transport },
    );
    expect(result.providerRequests).toBe(1);
    expect(result.imported).toBe(false);
    expect(result.diagnostic?.retryEligible).toBe(true);
    expect(result.diagnostic?.httpStatus).toBe(503);
    const checkpoint = writes[0] ?? {};
    expect(checkpoint.collectedIds ?? []).not.toContain("af:931906");
    expect(checkpoint.chargedIds ?? []).not.toContain("af:931906");
    expect(JSON.stringify(result)).not.toContain("secret-value");
  });

  it("keeps a transient lineup retry off the completed event list", async () => {
    const store = createMemoryStore();
    await seed(store);
    const urls: string[] = [];
    const transport: HttpTransport = async (input) => {
      const url = String(input);
      urls.push(url);
      const status = url.includes("/fixtures/lineups") ? 503 : 200;
      return new Response(JSON.stringify({ results: status === 200 ? 1 : 0, response: status === 200 ? [{ type: "Goal" }] : [] }), {
        status,
        headers: { "content-type": "application/json" },
      });
    };
    const result = await collectOneMappedFixtureEvents(
      scriptSql({ checkpoint: null, rows: [{ external_id: "af:931906", kickoff_at: "2022-08-25 16:05:00+00" }] }),
      store,
      { env: { API_FOOTBALL_KEY_01: "secret-value" }, transport, details: true },
    );
    expect(result.imported).toBe(true);
    expect(result.providerRequests).toBe(4);
    expect(result.retryEligible).toBe(true);
    expect(urls.some((url) => url.includes("/fixtures/events"))).toBe(true);
    expect(urls.filter((url) => url.includes("/fixtures/events"))).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("secret-value");
  });

  it("classifies schedules and exhausted categories without a provider call", () => {
    expect(classifyCollectionWorkload("official_standings", { requestId: "football_data:PL:standings:2026", mediaRequests: 100 }).reason).toBe("already_collected");
    expect(classifyCollectionWorkload("current_results", { requestId: "football_data:PL:results:2026-11-29:2026-12-27", mediaRequests: 100 }).reason).toBe("rolling_window_pending_approval");
    expect(proposedBudgetsActive(undefined)).toBe(false);
    expect(proposedBudgetsActive("OWNER_COLLECTION_BUDGET_OK")).toBe(true);
    expect(dailyAttemptCount({ collectedIds: ["af:837992"], at: "2026-12-13T15:57:34.860Z", httpCount: 1 } as never, new Date("2026-12-14T06:15:00Z"))).toBe(0);
    expect(dailyAttemptCount({ usageDate: "2026-12-14", httpCount: 2 }, new Date("2026-12-14T06:15:00Z"))).toBe(2);
    const blocked = recurringGate({ budgetToken: undefined, syncToken: undefined, paused: false, storageAllows: true, footballDataKey: false });
    expect(blocked.executeFootballData).toBe(false);
    expect(blocked.slice.footballDataPerRun).toBe(0);
    expect(blocked.slice.matchDetailDaily).toBe(8);
    expect(blocked.slice.batchRetrieval).toBe(false);
    const scores = recurringGate({ budgetToken: undefined, syncToken: "OWNER_FOOTBALL_SYNC_PRODUCTION_OK", paused: false, storageAllows: true, footballDataKey: true });
    expect(scores.approved).toBe(false);
    expect(scores.executeFootballData).toBe(true);
    expect(scores.slice.footballDataPerRun).toBe(8);
    expect(scores.slice.matchDetailDaily).toBe(8);
    expect(scores.blockers).toContain("budget_approval_required");
    const open = recurringGate({ budgetToken: "OWNER_COLLECTION_BUDGET_OK", syncToken: "OWNER_FOOTBALL_SYNC_PRODUCTION_OK", paused: false, storageAllows: true, footballDataKey: true });
    expect(open.executeFootballData).toBe(true);
    expect(open.slice.matchDetailRun).toBe(4);
    expect(classifyCollectionWorkload("media_discovery", { mediaRequests: 100 }).reason).toBe("media_budget_exhausted");
    expect(classifyCollectionWorkload("players", { mediaRequests: 100 }).reason).toBe("no_remaining_approved_budget");
    expect(classifyCollectionWorkload("news", { mediaRequests: 100 }).reason).toBe("unsupported");
    expect(classifyCollectionWorkload("data_quality", { mediaRequests: 100 }).providerRequests).toBe(0);
  });

  it("refreshes a results window that still includes today", () => {
    const now = new Date("2026-12-13T12:00:00Z");
    const closed = ["football_data:PL:results:2026-11-01:2026-11-20"];
    expect(footballDataRequestSatisfied("football_data:PL:standings:2026", undefined, now)).toBe(true);
    expect(footballDataRequestSatisfied("football_data:PL:results:2026-11-29:2026-12-27", undefined, now)).toBe(false);
    expect(footballDataRequestSatisfied("football_data:PL:results:2026-11-05:2026-11-10", closed, now)).toBe(true);
    expect(footballDataRequestSatisfied("football_data:PL:results:2027-01-01:2027-01-14", undefined, now)).toBe(false);
  });

  it("does not request a fixture that was already collected", async () => {
    const store = createMemoryStore();
    await seed(store);
    const { transport, urls } = eventsTransport();
    const sql = scriptSql({
      checkpoint: { collectedIds: ["af:931906"] },
      rows: [{ external_id: "af:931906", kickoff_at: "2022-08-25 16:05:00+00" }],
    });
    const result = await collectOneMappedFixtureEvents(sql, store, {
      env: { API_FOOTBALL_KEY_01: "secret-value" },
      transport,
    });
    expect(result.providerRequests).toBe(0);
    expect(result.reason).toBe("no_mapped_fixture_without_events");
    expect(urls).toEqual([]);
    expect(persist).not.toHaveBeenCalled();
  });
});
