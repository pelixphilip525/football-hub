import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/lib/api-management/store";
import { reserveQuota } from "@/lib/api-management/quota-reservation";
import { createFakeClock } from "@/lib/api-management/clock";
import {
  SUPPORTED_ENTITY_KINDS,
  createProductionPersistCanonical,
} from "@/lib/ingestion/persistence/production-writers";
import { buildMatchIdentityLockKey } from "@/lib/ingestion/persistence/match-identity";
import { buildPhase6InitialImportPlan } from "@/lib/ingestion/import-planner";
import { runImportPreflight } from "@/lib/ingestion/import-preflight";
import {
  normalizeApiFootballCountry,
  normalizeApiFootballSeason,
  normalizeApiFootballVenue,
} from "@/lib/ingestion/normalizers/api-football";
import { normalizeWikidataStadiumBinding } from "@/lib/ingestion/normalizers/wikidata";

describe("phase51 quota coordination (memory)", () => {
  it("atomically rolls back daily when minute is exhausted", async () => {
    const store = createMemoryStore();
    const group = await store.ensureQuotaGroup({
      providerCode: "api_football",
      name: "t",
      sharedAllowance: true,
      dailyLimit: 10,
      minuteLimit: 1,
      resetTimezone: "UTC",
    });
    const clock = createFakeClock(Date.parse("2026-06-01T12:00:00.000Z"));
    const first = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: "a",
      clock,
      owner: "o1",
    });
    expect(first.ok).toBe(true);
    const second = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: "b",
      clock,
      owner: "o2",
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toBe("minute_exhausted");
    const usage = await store.getOrCreateUsageDaily(
      group.id,
      "2026-06-01",
    );
    expect(usage.reservedCount).toBe(1);
  });

  it("blocks duplicate request keys from authorizing a second attempt", async () => {
    const store = createMemoryStore();
    const group = await store.ensureQuotaGroup({
      providerCode: "api_football",
      name: "dup",
      sharedAllowance: true,
      dailyLimit: 10,
      minuteLimit: 10,
      resetTimezone: "UTC",
    });
    const clock = createFakeClock(Date.parse("2026-06-01T14:00:00.000Z"));
    const a = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: "same",
      clock,
      owner: "w1",
    });
    const b = await reserveQuota({
      store,
      quotaGroup: group,
      requestKey: "same",
      clock,
      owner: "w2",
    });
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.reason).toBe("duplicate_in_flight");
  });
});

describe("phase51 writers and identity", () => {
  it("lists initial-import supported kinds and rejects transfers", async () => {
    expect(SUPPORTED_ENTITY_KINDS).toContain("match");
    expect(SUPPORTED_ENTITY_KINDS).not.toContain("transfer");
    const { persistCanonical } = createProductionPersistCanonical();
    const r = await persistCanonical({
      entityKind: "transfer",
      merged: {},
      contentHash: "x",
      action: "insert",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("unsupported");
  });

  it("buckets match identity locks by kickoff hour and unknown", () => {
    const a = buildMatchIdentityLockKey({
      competitionSeasonId: "s",
      homeTeamId: "h",
      awayTeamId: "a",
      kickoffAt: "2024-03-10T16:30:00.000Z",
    });
    const b = buildMatchIdentityLockKey({
      competitionSeasonId: "s",
      homeTeamId: "h",
      awayTeamId: "a",
      kickoffAt: "2024-03-10T16:55:00.000Z",
    });
    const u = buildMatchIdentityLockKey({
      competitionSeasonId: "s",
      homeTeamId: "h",
      awayTeamId: "a",
      kickoffAt: null,
    });
    expect(a).toBe(b);
    expect(u.endsWith("unknown")).toBe(true);
    expect(u).not.toBe(a);
  });
});

describe("phase51 normalizers for initial import", () => {
  it("normalizes AF country, venue, season", () => {
    expect(normalizeApiFootballCountry({ name: "England", code: "GB" }).iso2).toBe("GB");
    expect(normalizeApiFootballVenue({ venue: { id: 1, name: "X", city: "Y" } }).name).toBe(
      "X",
    );
    expect(
      normalizeApiFootballSeason({ year: 2023, current: true }, "39").seasonLabel,
    ).toContain("2023");
  });

  it("normalizes wikidata stadium bindings", () => {
    const s = normalizeWikidataStadiumBinding({
      stadium: { value: "http://www.wikidata.org/entity/Q1" },
      stadiumLabel: { value: "Emirates Stadium" },
      countryCode: { value: "GB" },
    });
    expect(s.name).toBe("Emirates Stadium");
    expect(s.countryIso2).toBe("GB");
  });
});

describe("phase51 import planner and preflight", () => {
  it("builds a dry-run plan with bounded API estimate", () => {
    const plan = buildPhase6InitialImportPlan();
    expect(plan.steps.length).toBeGreaterThan(5);
    expect(plan.totals.estimatedApiRequests).toBeGreaterThan(0);
    expect(plan.notes.some((n) => n.includes("Standings"))).toBe(true);
  });

  it("fail-closes without owner approval or durable store", () => {
    const store = createMemoryStore();
    const blocked = runImportPreflight({
      ownerApprovalToken: null,
      expectedApprovalToken: "YES",
      databaseTarget: "isolated_test",
      store,
      durableSqlStore: false,
      providerCode: "api_football",
      entityKinds: ["country", "match"],
      estimatedApiRequests: 5,
      maxApiRequests: 20,
      estimatedRecords: 100,
      maxRecords: 1000,
      batchSize: 25,
      maxBatchSize: 100,
      backupRecoverable: true,
      providerCapabilityVerified: true,
      quotaAvailable: true,
      schemaConstraintsSatisfied: true,
      storageProtectionOk: true,
      dependenciesReady: true,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.checks.some((c) => c.code === "owner_approval" && !c.ok)).toBe(true);
  });

  it("fail-closes silent backup waiver", () => {
    const store = createMemoryStore();
    const blocked = runImportPreflight({
      ownerApprovalToken: "YES",
      expectedApprovalToken: "YES",
      databaseTarget: "primary",
      store,
      durableSqlStore: true,
      providerCode: "openfootball",
      entityKinds: ["match"],
      estimatedApiRequests: 2,
      maxApiRequests: 20,
      estimatedRecords: 400,
      maxRecords: 1000,
      batchSize: 50,
      maxBatchSize: 100,
      backupRecoverable: false,
      backupWaiverApproved: true,
      backupWaiverToken: null,
      expectedBackupWaiverToken: "WAIVE-BACKUP",
      providerCapabilityVerified: true,
      quotaAvailable: true,
      schemaConstraintsSatisfied: true,
      storageProtectionOk: true,
      dependenciesReady: true,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.checks.some((c) => c.code === "backup_or_waiver" && !c.ok)).toBe(true);
  });

  it("plans OpenFootball 2024-25 representative fixtures", () => {
    const plan = buildPhase6InitialImportPlan();
    const of = plan.steps.find((s) => s.id === "openfootball_pl_2024_25");
    expect(of?.season).toBe("2024-25");
    expect(of?.endpointOrDataset).toContain("2024-25");
    expect(plan.exclusions).toContain("transfers");
  });
});
