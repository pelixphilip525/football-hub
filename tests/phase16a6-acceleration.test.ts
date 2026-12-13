import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/lib/api-management";
import { discoverQualityIssues, safeQualityCorrection } from "@/lib/admin/quality";
import { assertProbeBudget, COLLECTOR_PROBE_BUDGET, fixtureSampleSteps, fixedProbeSteps, PROBE_SKIPPED } from "@/lib/ingestion/collector-probe-plan";
import { readApiFootballEvents, readApiFootballStatistics } from "@/lib/ingestion/persistence/match-detail";
import { scheduleTick } from "@/lib/ingestion/schedule-policy";
import { acceptMediaCandidate, mediaDiscoveryPlan } from "@/lib/media/collection/discovery-plan";
import { workerTick } from "@/lib/workers/collection-cycle";
import { enqueueWorkload, runCollectionCycle } from "@/lib/workers/run-cycle";

describe("phase 16A.6 acceleration gates", () => {
  it("keeps the verification probe inside the approved budget and off restricted endpoints", () => {
    const steps = [...fixedProbeSteps(), ...fixtureSampleSteps(1)];
    expect(assertProbeBudget(steps).ok).toBe(true);
    expect(steps.length).toBeLessThanOrEqual(COLLECTOR_PROBE_BUDGET);
    expect(PROBE_SKIPPED).toContain("api_football_live");
    expect(PROBE_SKIPPED).toContain("football_data_events");
    expect(steps.some((step) => step.operation.includes("2025"))).toBe(false);
  });

  it("keeps media retrieval, the worker, and the scheduler off production", () => {
    expect(mediaDiscoveryPlan().retrieval).toBe(false);
    expect(mediaDiscoveryPlan().externalHttp).toBe(0);
    expect(workerTick({ target: "production", once: true }).reason).toBe("production_worker_not_activated");
    expect(scheduleTick({ production: true, activationToken: null, enabledCount: 0 }).executed).toBe(false);
    expect(safeQualityCorrection("identity_merge").automatic).toBe(false);
    expect(safeQualityCorrection("missing_statistic_as_zero").action).toBe("keep_unknown");
    expect(acceptMediaCandidate({ identityVerified: true, license: null }).accept).toBe(false);
    expect(discoverQualityIssues({ events: 0, lineups: 0, media: 71, conflicts: 2 }).some((item) => item.kind === "identity_conflict" && !item.correction.automatic)).toBe(true);
  });

  it("leases a job, retries a failure, and keeps a missing statistic unknown", async () => {
    const store = createMemoryStore();
    await enqueueWorkload(store, "data_quality", "quality-1");
    let calls = 0;
    const first = await runCollectionCycle({
      store,
      owner: "worker-a",
      nowMs: 1_000,
      quotaOk: true,
      storageOk: true,
      shuttingDown: false,
      handlers: { data_quality: async () => { calls += 1; throw new Error("temporary"); } },
    });
    expect(first.reason).toBe("retry_or_failed");
    const paused = await runCollectionCycle({
      store,
      owner: "worker-b",
      nowMs: 1_000,
      quotaOk: false,
      storageOk: true,
      shuttingDown: false,
      handlers: { data_quality: async () => ({ checkpoint: { ok: true } }) },
    });
    expect(paused.reason).toBe("quota_paused");
    expect(calls).toBe(1);
    const events = readApiFootballEvents({ response: [{ time: { elapsed: null }, team: { id: 1 }, type: "Goal" }] });
    expect(events[0]?.minute).toBeNull();
    const stats = readApiFootballStatistics({ response: [{ team: { id: 1 }, statistics: [{ type: "Total Shots", value: null }] }] });
    expect(stats[0]?.shots).toBeNull();
  });
});
