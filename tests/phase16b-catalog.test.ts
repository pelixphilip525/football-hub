import { afterEach, describe, expect, it, vi } from "vitest";
import type postgres from "postgres";
import { createMemoryStore, resetCircuitBreakersForTests, type HttpTransport } from "@/lib/api-management";
import { emptyCheckpoint } from "@/lib/media/collection/engine";
import { mergeMediaCheckpoint } from "@/lib/media/collection/durable";
import { createMockJsonTransport } from "@/lib/providers/shared/mock-transport";
import { collectOneCatalog, nextCatalogTarget, squadRows, type CatalogTarget } from "@/lib/workers/catalog-collect";
import { recurringGate } from "@/lib/workers/collection-policy";
import { runCollectorPasses } from "@/lib/workers/run-due";

vi.mock("@/lib/ingestion/persistence/bulk-player-persist", () => ({
  bulkPersistPlayers: vi.fn(async () => ({ insertedPlayers: 1 })),
}));

const team: CatalogTarget = { externalId: "44", teamId: "team-1", teamKind: "club", name: "Burnley" };

function scriptSql(checkpoint: unknown, rows: CatalogTarget[]) {
  return ((strings: TemplateStringsArray) => {
    const query = strings.join(" ");
    if (query.includes("sync_jobs")) return Promise.resolve([{ checkpoint_json: checkpoint }]);
    if (query.includes("from ingestion.external_entity_ids")) return Promise.resolve(rows);
    return Promise.resolve([]);
  }) as unknown as postgres.Sql;
}

afterEach(() => resetCircuitBreakersForTests());

describe("catalog and media collection", () => {
  it("discovers a squad before a transfer and skips a collected team", () => {
    expect(nextCatalogTarget([team], {}).category).toBe("squads");
    expect(nextCatalogTarget([team], { squads: ["44"] })?.category).toBe("coaches");
    expect(nextCatalogTarget([team], { squads: ["44"], coaches: ["44"], transfers: ["44"], teams: ["44"] })).toBeNull();
    expect(nextCatalogTarget([team], {}).category).not.toBe("transfers");
  });

  it("maps a squad payload onto existing player persistence without a second membership date", () => {
    const rows = squadRows({ response: [{ players: [{ id: 7, name: "A. Player", number: 9, position: "Attacker" }] }] }, "team-1", "2026-12-14");
    expect(rows[0]).toMatchObject({ externalId: "7", teamId: "team-1", membershipStartDate: "2026-12-14", providerCode: "api_football" });
  });

  it("dispatches one squad request and keeps the checkpoint for a repeat", async () => {
    const store = createMemoryStore();
    const group = await store.ensureQuotaGroup({ providerCode: "api_football", name: "shared-default", sharedAllowance: true, dailyLimit: 8, minuteLimit: 10, resetTimezone: "UTC" });
    await store.upsertCredentialRef({ providerCode: "api_football", secretEnvVar: "API_FOOTBALL_KEY_01", quotaGroupId: group.id, isEnabled: true, health: "healthy" });
    const urls: string[] = [];
    const transport: HttpTransport = async (input, init) => {
      urls.push(String(input));
      return createMockJsonTransport([{ match: "/players/squads", status: 200, body: { results: 1, response: [{ players: [{ id: 7, name: "A. Player", position: "Attacker" }] }] } }])(input, init);
    };
    const first = await collectOneCatalog(scriptSql({}, [team]), store, { env: { API_FOOTBALL_KEY_01: "test-key" }, transport });
    expect(first.imported).toBe(true);
    expect(first.providerRequests).toBe(1);
    expect(urls).toHaveLength(1);
    const second = await collectOneCatalog(scriptSql({ squads: ["44"], coaches: ["44"], transfers: ["44"], teams: ["44"] }, [team]), store, { env: { API_FOOTBALL_KEY_01: "test-key" }, transport });
    expect(second.providerRequests).toBe(0);
    expect(urls).toHaveLength(1);
  });

  it("marks a transient provider failure as retryable and does not store the target", async () => {
    const store = createMemoryStore();
    const group = await store.ensureQuotaGroup({ providerCode: "api_football", name: "shared-default", sharedAllowance: true, dailyLimit: 8, minuteLimit: 10, resetTimezone: "UTC" });
    await store.upsertCredentialRef({ providerCode: "api_football", secretEnvVar: "API_FOOTBALL_KEY_01", quotaGroupId: group.id, isEnabled: true, health: "healthy" });
    const transport: HttpTransport = async (input, init) => createMockJsonTransport([{ match: "/players/squads", status: 503, body: {} }])(input, init);
    const result = await collectOneCatalog(scriptSql({}, [team]), store, { env: { API_FOOTBALL_KEY_01: "test-key" }, transport });
    expect(result.providerRequests).toBe(1);
    expect(result.retryEligible).toBe(true);
    expect(result.imported).toBe(false);
  });

  it("merges a local media checkpoint once and keeps completed targets", () => {
    const local = { ...emptyCheckpoint(), completed: ["players:p1"], permanent: [{ id: "players:p2", reason: "license" }], ledger: { requests: 100, failed: 43, retries: 5, uploads: 10, uploadBytes: 221738 } };
    const first = mergeMediaCheckpoint(local, null, "2026-12-14");
    expect(first.completed).toEqual(["players:p1"]);
    expect(first.lifetimeRequests).toBe(100);
    expect(first.ledger.requests).toBe(0);
    const second = mergeMediaCheckpoint(local, first, "2026-12-14");
    expect(second.completed).toEqual(["players:p1"]);
    expect(second.lifetimeRequests).toBe(100);
  });

  it("runs several collectors in one pass and stops at the daily cap", async () => {
    let confirmed = 0;
    const calls: string[] = [];
    const jobs = await runCollectorPasses({
      budget: 8,
      deadlineMs: Date.now() + 1000,
      confirmed: async () => confirmed,
      events: async (remaining) => {
        const spent = Math.min(4, remaining);
        confirmed += spent;
        calls.push("events");
        return { providerRequests: spent, imported: true };
      },
      catalog: async (remaining) => {
        if (remaining <= 0 || calls.includes("catalog")) return { providerRequests: 0, imported: false };
        confirmed += 1;
        calls.push("catalog");
        return { providerRequests: 1, imported: true };
      },
      media: async () => ({ providerRequests: 0, imported: false }),
    });
    expect(calls.filter((item) => item === "events").length).toBeGreaterThan(1);
    expect(jobs.some((job) => job.kind === "catalog" && job.providerRequests === 1)).toBe(true);
    expect(confirmed).toBeLessThanOrEqual(8);
  });

  it("blocks collection when storage is past the existing gate", () => {
    const gate = recurringGate({ budgetToken: "OWNER_COLLECTION_BUDGET_OK", syncToken: "OWNER_FOOTBALL_SYNC_PRODUCTION_OK", paused: false, storageAllows: false, footballDataKey: true });
    expect(gate.blockers).toContain("storage_restricted");
    expect(gate.executeFootballData).toBe(false);
  });
});
