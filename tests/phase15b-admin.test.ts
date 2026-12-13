import { describe, expect, it } from "vitest";
import { discoverCredentialEnvSlots } from "@/lib/api-management/credential-env";
import { quotaRemaining, reconcileCredentials } from "@/lib/admin/credentials";
import {
  cancelWithoutInterrupting,
  duplicateActiveJob,
  parseJobPlan,
  productionExecutionDecision,
  publicCheckpoint,
  resumeFromCheckpoint,
  scheduleDecision,
  canTransition,
} from "@/lib/admin/jobs";

describe("phase 15b providers and jobs", () => {
  it("discovers a high slot number without a fixed maximum", () => {
    const report = discoverCredentialEnvSlots({
      API_FOOTBALL_KEY_100: "one-secret",
      FOOTBALL_DATA_KEY_2: "two-secret",
      API_FOOTBALL_KEY_7: "",
    });
    expect(report.totalConfigured).toBe(2);
    expect(report.slotNumbersByProvider.api_football).toEqual([100]);
    expect(JSON.stringify(report)).not.toContain("one-secret");
  });

  it("classifies active, new, stale, and disabled credential references", () => {
    const rows = reconcileCredentials(
      [
        { providerCode: "api_football", envVar: "API_FOOTBALL_KEY_1" },
        { providerCode: "api_football", envVar: "API_FOOTBALL_KEY_4" },
      ],
      [
        { providerCode: "api_football", secretEnvVar: "API_FOOTBALL_KEY_1", isEnabled: true, health: "ok" },
        { providerCode: "api_football", secretEnvVar: "API_FOOTBALL_KEY_2", isEnabled: true, health: "ok" },
        { providerCode: "api_football", secretEnvVar: "API_FOOTBALL_KEY_3", isEnabled: false, health: "unknown" },
      ],
    );
    expect(rows.map((row) => row.classification)).toEqual(["active", "stale", "disabled", "newly_configured"]);
  });

  it("keeps unknown quota distinct from zero remaining", () => {
    expect(quotaRemaining(null, 0, 0)).toEqual({ state: "unknown", remaining: null });
    expect(quotaRemaining(10, 4, 6)).toEqual({ state: "known", remaining: 0 });
    expect(quotaRemaining(10, 1, 2)).toEqual({ state: "known", remaining: 7 });
  });

  it("validates plans and refuses production execution", () => {
    const denied = parseJobPlan({ kind: "news", competitionId: "", season: "2026/27", from: "2026-08-01", to: "2026-08-02", provider: "api_football", requestBudget: 10, byteBudget: 1000, concurrency: 1 });
    expect(denied.ok && denied.plan.state).toBe("disabled");
    expect(denied.ok && denied.plan.estimatedRequests).toBe(0);
    const bad = parseJobPlan({ kind: "current_season_fixtures", competitionId: "not-a-uuid", season: "2026", from: "2026-08-01", to: "2026-08-02", provider: "api_football", requestBudget: 10, byteBudget: 1000, concurrency: 1 });
    expect(bad.ok).toBe(false);
    expect(productionExecutionDecision().reason).toBe("production_execution_disabled");
    expect(publicCheckpoint({ cursor: "page-2", apiKey: "super-secret" })).toContain("[redacted]");
    expect(publicCheckpoint({ cursor: "page-2", apiKey: "super-secret" })).not.toContain("super-secret");
  });

  it("guards lifecycle, duplicates, resume, and cancellation", () => {
    expect(canTransition("draft", "planned")).toBe(true);
    expect(canTransition("running", "cancelled")).toBe(false);
    expect(cancelWithoutInterrupting("running").ok).toBe(false);
    expect(cancelWithoutInterrupting("queued")).toEqual({ ok: true, next: "cancelled" });
    expect(duplicateActiveJob([{ scope: "same", state: "queued" }], "same")).toBe(true);
    expect(duplicateActiveJob([{ scope: "same", state: "completed" }], "same")).toBe(false);
    expect(resumeFromCheckpoint("paused", { cursor: "page-2" })).toEqual({ ok: true, next: "queued", cursor: "page-2" });
    expect(resumeFromCheckpoint("failed", null).ok).toBe(false);
  });

  it("rejects schedules that exceed a known budget or lack permission", () => {
    expect(scheduleDecision({ frequencyMinutes: 0.25, timeZone: "UTC", requestBudget: 1, runsAlreadyPlanned: 0, dailyLimit: 100, permissionKnown: true }).ok).toBe(false);
    expect(scheduleDecision({ frequencyMinutes: 15, timeZone: "UTC", requestBudget: 10, runsAlreadyPlanned: 0, dailyLimit: null, permissionKnown: true }).reason).toMatch(/Unknown quota/);
    const over = scheduleDecision({ frequencyMinutes: 15, timeZone: "UTC", requestBudget: 10, runsAlreadyPlanned: 0, dailyLimit: 20, permissionKnown: true });
    expect(over.ok).toBe(false);
    const allowed = scheduleDecision({ frequencyMinutes: 1440, timeZone: "UTC", requestBudget: 1, runsAlreadyPlanned: 0, dailyLimit: 10, permissionKnown: true });
    expect(allowed.ok).toBe(true);
    expect(allowed.ok && allowed.activation).toBe("disabled");
  });
});
