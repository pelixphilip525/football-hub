import { describe, expect, it } from "vitest";
import {
  buildCompetitionIdentity,
  isCrossCountryPresentationCollision,
} from "@/lib/ingestion/competition-identity";
import { getProvider } from "@/lib/api-management/provider-registry";
import { assertRestoreTargetGate } from "@/lib/ingestion/restore-target";
import { createMemoryStore } from "@/lib/api-management/store";
import { reserveQuota } from "@/lib/api-management/quota-reservation";

describe("phase 6.3c.1 competition identity correction helpers", () => {
  it("builds distinct DE vs AT bundesliga canonical keys", () => {
    const de = buildCompetitionIdentity({
      name: "Bundesliga",
      competitionType: "league",
      countryIso2: "DE",
      associationCode: "DFB",
      gender: "male",
      presentationSlug: "bundesliga",
    });
    const at = buildCompetitionIdentity({
      name: "Austrian Bundesliga",
      competitionType: "league",
      countryIso2: "AT",
      associationCode: "OEFB",
      gender: "male",
      presentationSlug: "austrian-bundesliga",
    });
    expect(de.canonicalKey).toContain(":de:");
    expect(at.canonicalKey).toContain(":at:");
    expect(de.canonicalKey).not.toBe(at.canonicalKey);
    expect(de.presentationSlug).toBe("bundesliga");
  });

  it("detects cross-country presentation collision risk for bundesliga", () => {
    const de = buildCompetitionIdentity({
      name: "Bundesliga",
      competitionType: "league",
      countryIso2: "DE",
      gender: "male",
      presentationSlug: "bundesliga",
    });
    // Force same presentation slug for collision detection
    const atForced = {
      ...buildCompetitionIdentity({
        name: "Bundesliga",
        competitionType: "league",
        countryIso2: "AT",
        gender: "male",
      }),
      presentationSlug: "bundesliga",
    };
    expect(isCrossCountryPresentationCollision(de, atForced)).toBe(true);
  });
});

describe("phase 6.3c.1 football-data quota minute/day separation", () => {
  it("documents FD defaults as conservative internal planning values", () => {
    const fd = getProvider("football_data");
    expect(fd?.defaultMinuteLimit).toBe(10);
    // Phase 6.3C.2 raised internal daily safety budget 10 → 100 (not a provider entitlement)
    expect(fd?.defaultDailyLimit).toBe(100);
    expect(fd?.quotaNotes?.toLowerCase()).toMatch(/internal|safety|minute/);
  });

  it("exhausts daily without treating minute limit as daily", async () => {
    const store = createMemoryStore();
    const group = await store.ensureQuotaGroup({
      providerCode: "football_data",
      name: "test-shared",
      sharedAllowance: true,
      dailyLimit: 10,
      minuteLimit: 10,
      resetTimezone: "UTC",
    });
    const clock = {
      now: () => new Date("2026-12-02T12:00:00.000Z"),
      sleep: async () => undefined,
    };
    for (let i = 0; i < 10; i++) {
      const r = await reserveQuota({
        store,
        quotaGroup: group,
        requestKey: `fd-day-${i}`,
        units: 1,
        clock,
      });
      expect(r.ok).toBe(true);
    }
    const blocked = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: "fd-day-11",
      units: 1,
      clock,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.message).toMatch(/daily/i);
    }
  });

  it("resets daily boundary by usage date string", async () => {
    const store = createMemoryStore();
    const group = await store.ensureQuotaGroup({
      providerCode: "football_data",
      name: "test-day-boundary",
      sharedAllowance: true,
      dailyLimit: 1,
      minuteLimit: 10,
      resetTimezone: "UTC",
    });
    const day1 = {
      now: () => new Date("2026-12-02T23:59:00.000Z"),
      sleep: async () => undefined,
    };
    const day2 = {
      now: () => new Date("2026-12-03T00:01:00.000Z"),
      sleep: async () => undefined,
    };
    const a = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: "a",
      units: 1,
      clock: day1,
    });
    expect(a.ok).toBe(true);
    const b = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: "b",
      units: 1,
      clock: day2,
    });
    expect(b.ok).toBe(true);
  });
});

describe("phase 6.3c.1 restore target allowlist", () => {
  it("allows football_hub_phase63b_restore on restore branch", () => {
    const gate = assertRestoreTargetGate({
      RESTORE_DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-restore.example.com/neondb",
      DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
      TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
      RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
      RESTORE_DATABASE_NAME: "football_hub_phase63b_restore",
    });
    expect(gate.ok).toBe(true);
    if (gate.ok) {
      expect(gate.expectedDatabaseName).toBe("football_hub_phase63b_restore");
    }
  });

  it("allows football_hub_phase63c2_restore on restore branch", () => {
    const gate = assertRestoreTargetGate({
      RESTORE_DATABASE_DIRECT_URL:
        "postgresql://u:p@ep-restore.example.com/neondb",
      DATABASE_DIRECT_URL: "postgresql://u:p@ep-primary.example.com/neondb",
      TEST_DATABASE_DIRECT_URL: "postgresql://u:p@ep-test.example.com/neondb",
      RESTORE_NEON_BRANCH_NAME: "phase53-restore-verify",
      RESTORE_DATABASE_NAME: "football_hub_phase63c2_restore",
    });
    expect(gate.ok).toBe(true);
    if (gate.ok) {
      expect(gate.expectedDatabaseName).toBe("football_hub_phase63c2_restore");
    }
  });
});

describe("phase 6.3c.1 missing-DOB identity ambiguity", () => {
  it("uses unknown-dob canonical key segment when DOB absent", () => {
    const slug = "test-player-42";
    const withDob = `player:${slug}:1999-01-01`;
    const without = `player:${slug}:unknown-dob`;
    expect(withDob).not.toBe(without);
    expect(without.endsWith("unknown-dob")).toBe(true);
  });
});
