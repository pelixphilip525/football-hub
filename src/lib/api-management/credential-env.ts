import { createHash } from "node:crypto";

/**
 * Dynamic API credential discovery from numbered environment variables.
 * Secrets never leave this module as return values in public summaries.
 * Phase 4 will consume refs + quota groups; this module only discovers env slots.
 */

export type CredentialEnvProviderConfig = {
  /** Canonical provider code (matches providers registry / DB provider_code). */
  providerCode: string;
  /**
   * Env var prefix including trailing underscore, e.g. `API_FOOTBALL_KEY_`.
   * Slot numbers may be zero-padded or bare (`01`, `1`, `100`).
   */
  envVarPrefix: string;
};

const builtinProviders: CredentialEnvProviderConfig[] = [
  {
    providerCode: "api_football",
    envVarPrefix: "API_FOOTBALL_KEY_",
  },
  {
    providerCode: "football_data",
    envVarPrefix: "FOOTBALL_DATA_KEY_",
  },
];

/** Mutable registry so future providers can register without schema/code forks. */
const providerRegistry: CredentialEnvProviderConfig[] = [...builtinProviders];

export function listCredentialEnvProviders(): readonly CredentialEnvProviderConfig[] {
  return providerRegistry;
}

/**
 * Register (or replace) a provider credential env pattern.
 * Adding credentials for a registered provider still requires only env vars — no code change.
 */
export function registerCredentialEnvProvider(
  config: CredentialEnvProviderConfig,
): void {
  if (!config.providerCode.trim()) {
    throw new Error("providerCode is required");
  }
  if (!config.envVarPrefix.endsWith("_")) {
    throw new Error("envVarPrefix must end with '_'");
  }
  const idx = providerRegistry.findIndex(
    (p) => p.providerCode === config.providerCode,
  );
  if (idx >= 0) {
    providerRegistry[idx] = config;
  } else {
    providerRegistry.push(config);
  }
}

/** Test helper — restores built-in providers only. */
export function resetCredentialEnvProvidersForTests(): void {
  providerRegistry.splice(0, providerRegistry.length, ...builtinProviders);
}

export type DiscoveredCredentialSlot = {
  providerCode: string;
  envVar: string;
  slotNumber: number;
};

export type CredentialDuplicateGroup = {
  /** Env var names that collide on an internal fingerprint (fingerprints never returned). */
  envVars: string[];
};

export type CredentialDiscoveryReport = {
  providers: Array<{
    providerCode: string;
    envVarPrefix: string;
    configuredCount: number;
    slots: DiscoveredCredentialSlot[];
  }>;
  totalConfigured: number;
  emptySkipped: number;
  /** Nonconsecutive / sparse numbers are fully supported — this is informational. */
  slotNumbersByProvider: Record<string, number[]>;
  duplicateGroups: CredentialDuplicateGroup[];
  hasDuplicates: boolean;
};

function fingerprintSecret(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function matchSlot(
  envVar: string,
  prefix: string,
): { slotNumber: number } | null {
  if (!envVar.startsWith(prefix)) return null;
  const suffix = envVar.slice(prefix.length);
  if (!/^\d+$/.test(suffix)) return null;
  // Preserve numeric value (01 and 1 are the same slot number; both env names allowed).
  return { slotNumber: Number.parseInt(suffix, 10) };
}

/**
 * Discover numbered credential env slots for all registered providers.
 * - Dynamic N (no hardcoded max)
 * - Nonconsecutive numbers allowed
 * - Empty values ignored
 * - Duplicate secrets detected via SHA-256 fingerprint (secrets not returned/logged)
 */
export type CredentialEnvMap = Record<string, string | undefined>;

export function discoverCredentialEnvSlots(
  env: CredentialEnvMap = process.env,
  providers: readonly CredentialEnvProviderConfig[] = providerRegistry,
): CredentialDiscoveryReport {
  const providerReports: CredentialDiscoveryReport["providers"] = [];
  const slotNumbersByProvider: Record<string, number[]> = {};
  let emptySkipped = 0;
  let totalConfigured = 0;

  /** fingerprint -> env vars */
  const fingerprintMap = new Map<string, string[]>();

  for (const provider of providers) {
    const slots: DiscoveredCredentialSlot[] = [];
    const numbers: number[] = [];

    for (const rawKey of Object.keys(env)) {
      const matched = matchSlot(rawKey, provider.envVarPrefix);
      if (!matched) continue;

      const raw = env[rawKey];
      if (raw === undefined || raw.trim() === "") {
        emptySkipped += 1;
        continue;
      }

      const secret = raw.trim();
      const fp = fingerprintSecret(secret);
      const existing = fingerprintMap.get(fp) ?? [];
      existing.push(rawKey);
      fingerprintMap.set(fp, existing);

      slots.push({
        providerCode: provider.providerCode,
        envVar: rawKey,
        slotNumber: matched.slotNumber,
      });
      numbers.push(matched.slotNumber);
      totalConfigured += 1;
    }

    slots.sort(
      (a, b) =>
        a.slotNumber - b.slotNumber || a.envVar.localeCompare(b.envVar),
    );
    numbers.sort((a, b) => a - b);
    slotNumbersByProvider[provider.providerCode] = numbers;

    providerReports.push({
      providerCode: provider.providerCode,
      envVarPrefix: provider.envVarPrefix,
      configuredCount: slots.length,
      slots,
    });
  }

  const duplicateGroups: CredentialDuplicateGroup[] = [];
  for (const envVars of fingerprintMap.values()) {
    if (envVars.length > 1) {
      // Fingerprints stay in-memory only — never included in returned reports.
      duplicateGroups.push({
        envVars: [...envVars].sort(),
      });
    }
  }
  duplicateGroups.sort((a, b) => a.envVars.join(",").localeCompare(b.envVars.join(",")));

  return {
    providers: providerReports,
    totalConfigured,
    emptySkipped,
    slotNumbersByProvider,
    duplicateGroups,
    hasDuplicates: duplicateGroups.length > 0,
  };
}

/**
 * Safe count summary for health/admin — never includes secret values or full fingerprints.
 * Backward-compatible fields for existing callers.
 */
export function listConfiguredCredentialSlots(
  env: CredentialEnvMap = process.env,
) {
  const report = discoverCredentialEnvSlots(env);
  const byCode = Object.fromEntries(
    report.providers.map((p) => [p.providerCode, p.configuredCount]),
  );

  return {
    apiFootballSlots: byCode.api_football ?? 0,
    footballDataSlots: byCode.football_data ?? 0,
    byProvider: byCode,
    totalConfigured: report.totalConfigured,
    emptySkipped: report.emptySkipped,
    duplicateEnvVarGroups: report.duplicateGroups.map((g) => g.envVars),
    hasDuplicates: report.hasDuplicates,
    slotNumbersByProvider: report.slotNumbersByProvider,
  };
}

/** Map discovered slots to DB-ready credential references (env var names only). */
export function toCredentialRefDrafts(report: CredentialDiscoveryReport): Array<{
  providerCode: string;
  secretEnvVar: string;
  label: string;
  health: "unknown";
  isEnabled: true;
  priorityWeight: number;
}> {
  return report.providers.flatMap((p) =>
    p.slots.map((slot, index) => ({
      providerCode: slot.providerCode,
      secretEnvVar: slot.envVar,
      label: `${slot.providerCode}#${slot.slotNumber}`,
      health: "unknown" as const,
      isEnabled: true as const,
      /** Stable default weight; Phase 4 may adjust. Lower index => slightly higher weight. */
      priorityWeight: Math.max(1, 1000 - index),
    })),
  );
}
