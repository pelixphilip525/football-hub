import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/lib/api-management";
import { assertProductionQuotaReady, isMemoryQuotaStore } from "@/lib/api-management/durable-quota";
import { usageDateKey } from "@/lib/api-management/quota-manager";
import { confirmReservation, reserveQuota } from "@/lib/api-management/quota-reservation";
import { COLLECTOR_CATEGORIES, buildCollectorPlan } from "@/lib/ingestion/collector-catalog";
import { NEWS_SOURCES } from "@/lib/news/collection";

describe("phase 16A.5 quota and collectors", () => {
  it("fails closed when production quota accounting is only in memory", async () => {
    const store = createMemoryStore();
    expect(isMemoryQuotaStore(store)).toBe(true);
    await expect(assertProductionQuotaReady(store)).resolves.toEqual({ ok: false, reason: "durable_quota_required" });
  });

  it("confirms one reservation once when the same request is confirmed again", async () => {
    const store = createMemoryStore();
    const group = await store.ensureQuotaGroup({
      providerCode: "football_data",
      name: "shared-default",
      sharedAllowance: true,
      dailyLimit: 100,
      minuteLimit: 10,
      resetTimezone: "UTC",
    });
    const reserved = await reserveQuota({ store, quotaGroup: group, requestKey: "phase16a5-once" });
    expect(reserved.ok).toBe(true);
    if (!reserved.ok) return;
    await confirmReservation(store, reserved.reservation, group);
    await confirmReservation(store, reserved.reservation, group);
    const usage = await store.getOrCreateUsageDaily(group.id, usageDateKey(group));
    expect(usage.reservedCount).toBe(1);
    expect(usage.confirmedCount).toBe(1);
  });

  it("plans every missing-data category with retrieval off", () => {
    expect(COLLECTOR_CATEGORIES).toHaveLength(14);
    for (const category of COLLECTOR_CATEGORIES) {
      const plan = buildCollectorPlan(category);
      expect(plan.ok).toBe(true);
      if (!plan.ok) continue;
      expect(plan.retrieval).toBe(false);
      expect(plan.productionWrites).toBe(false);
      expect(plan.requests).toBe(0);
      expect(plan.blockers).toContain("retrieval_not_enabled");
    }
    expect(buildCollectorPlan("media").ok).toBe(false);
    expect(NEWS_SOURCES.every((source) => source.enabled === false)).toBe(true);
  });
});
