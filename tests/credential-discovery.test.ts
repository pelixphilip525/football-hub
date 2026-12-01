import { describe, expect, it, afterEach } from "vitest";
import {
  assertCredentialSchemaSupportsDynamicKeys,
  discoverCredentialEnvSlots,
  listConfiguredCredentialSlots,
  listCredentialEnvProviders,
  registerCredentialEnvProvider,
  resetCredentialEnvProvidersForTests,
  toCredentialRefDrafts,
} from "@/lib/api-management";

function synthProviderSlots(
  prefix: string,
  count: number,
  opts: { nonconsecutive?: boolean; emptyEvery?: number; duplicatePair?: boolean } = {},
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (let i = 1; i <= count; i += 1) {
    const slot = opts.nonconsecutive ? i * 3 : i;
    const key = `${prefix}${String(slot).padStart(2, "0")}`;
    if (opts.emptyEvery && i % opts.emptyEvery === 0) {
      env[key] = "   ";
      continue;
    }
    env[key] = `synthetic-secret-${prefix}-${slot}`;
  }
  if (opts.duplicatePair && count >= 2) {
    env[`${prefix}99`] = env[`${prefix}${opts.nonconsecutive ? "03" : "01"}`];
  }
  return env;
}

afterEach(() => {
  resetCredentialEnvProvidersForTests();
});

describe("Phase 3 schema support for dynamic credentials", () => {
  it("stores env refs with health, enablement, and quota groups — not secrets", () => {
    const result = assertCredentialSchemaSupportsDynamicKeys();
    expect(result.ok).toBe(true);
    expect(result.credentialColumns).toContain("secret_env_var");
    expect(result.credentialColumns).toContain("health");
    expect(result.credentialColumns).toContain("is_enabled");
    expect(result.quotaColumns).toContain("shared_allowance");
    expect(result.quotaColumns).toContain("provider_code");
  });
});

describe("dynamic credential env discovery", () => {
  it.each([0, 1, 3, 10, 20, 50, 100] as const)(
    "discovers %i API-Football credential slots without hardcoded limits",
    (count) => {
      const env = {
        ...synthProviderSlots("API_FOOTBALL_KEY_", count),
        UNRELATED: "nope",
      };

      const report = discoverCredentialEnvSlots(env);
      const af = report.providers.find((p) => p.providerCode === "api_football");
      expect(af?.configuredCount).toBe(count);
      expect(report.totalConfigured).toBe(count);

      const summary = listConfiguredCredentialSlots(env);
      expect(summary.apiFootballSlots).toBe(count);
      expect(summary.byProvider.api_football).toBe(count);
      expect(JSON.stringify(summary)).not.toMatch(/synthetic-secret/);
      expect(JSON.stringify(report.providers)).not.toMatch(/synthetic-secret/);
    },
  );

  it("supports nonconsecutive slot numbers and ignores empty values", () => {
    const env = {
      API_FOOTBALL_KEY_01: "alpha",
      API_FOOTBALL_KEY_02: "",
      API_FOOTBALL_KEY_05: "   ",
      API_FOOTBALL_KEY_07: "beta",
      API_FOOTBALL_KEY_100: "gamma",
      FOOTBALL_DATA_KEY_01: "fd-one",
      FOOTBALL_DATA_KEY_20: "fd-twenty",
    };

    const report = discoverCredentialEnvSlots(env);
    expect(report.slotNumbersByProvider.api_football).toEqual([1, 7, 100]);
    expect(report.slotNumbersByProvider.football_data).toEqual([1, 20]);
    expect(report.emptySkipped).toBeGreaterThanOrEqual(2);
    expect(report.totalConfigured).toBe(5);
  });

  it("detects duplicate credentials securely without exposing secrets", () => {
    const env = {
      API_FOOTBALL_KEY_01: "same-secret-value",
      API_FOOTBALL_KEY_04: "same-secret-value",
      API_FOOTBALL_KEY_09: "other",
      FOOTBALL_DATA_KEY_01: "same-secret-value",
    };

    const report = discoverCredentialEnvSlots(env);
    expect(report.hasDuplicates).toBe(true);
    expect(report.duplicateGroups.length).toBe(1);
    expect(report.duplicateGroups[0]?.envVars).toEqual([
      "API_FOOTBALL_KEY_01",
      "API_FOOTBALL_KEY_04",
      "FOOTBALL_DATA_KEY_01",
    ]);
    expect(JSON.stringify(report)).not.toContain("same-secret-value");
    expect(JSON.stringify(report)).not.toMatch(/fingerprint/i);
    expect(JSON.stringify(report)).not.toMatch(/[a-f0-9]{64}/i);

    const summary = listConfiguredCredentialSlots(env);
    expect(summary.hasDuplicates).toBe(true);
    expect(summary.duplicateEnvVarGroups[0]).toContain("API_FOOTBALL_KEY_01");
    expect(JSON.stringify(summary)).not.toContain("same-secret-value");
  });

  it("maps discoveries to DB credential ref drafts (env names only)", () => {
    const env = synthProviderSlots("API_FOOTBALL_KEY_", 3);
    const drafts = toCredentialRefDrafts(discoverCredentialEnvSlots(env));
    expect(drafts).toHaveLength(3);
    for (const draft of drafts) {
      expect(draft.secretEnvVar).toMatch(/^API_FOOTBALL_KEY_\d+$/);
      expect(draft.health).toBe("unknown");
      expect(draft.isEnabled).toBe(true);
      expect(draft).not.toHaveProperty("secret");
      expect(Object.values(draft).join("|")).not.toMatch(/synthetic-secret/);
    }
  });

  it("allows future providers to register credential env patterns", () => {
    registerCredentialEnvProvider({
      providerCode: "future_stats",
      envVarPrefix: "FUTURE_STATS_KEY_",
    });
    expect(
      listCredentialEnvProviders().some((p) => p.providerCode === "future_stats"),
    ).toBe(true);

    const env = {
      FUTURE_STATS_KEY_01: "fs-a",
      FUTURE_STATS_KEY_02: "fs-b",
      FUTURE_STATS_KEY_10: "fs-c",
    };

    const report = discoverCredentialEnvSlots(env);
    const future = report.providers.find((p) => p.providerCode === "future_stats");
    expect(future?.configuredCount).toBe(3);
    expect(report.slotNumbersByProvider.future_stats).toEqual([1, 2, 10]);
  });

  it("does not make real API requests while scanning credentials", () => {
    const env = {
      ...synthProviderSlots("API_FOOTBALL_KEY_", 20, { nonconsecutive: true }),
      ...synthProviderSlots("FOOTBALL_DATA_KEY_", 10),
    };
    // Pure sync discovery — no fetch/network surface.
    const report = discoverCredentialEnvSlots(env);
    expect(report.totalConfigured).toBe(30);
  });
});
