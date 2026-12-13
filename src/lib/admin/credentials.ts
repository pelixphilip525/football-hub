import { discoverCredentialEnvSlots, type CredentialEnvMap } from "@/lib/api-management/credential-env";

export type StoredCredentialRef = {
  providerCode: string;
  secretEnvVar: string;
  isEnabled: boolean;
  health: string;
};

export type CredentialClass = "active" | "newly_configured" | "stale" | "disabled";

export type ReconciliationRow = {
  providerCode: string;
  envVar: string;
  classification: CredentialClass;
  health: string | null;
};

export function reconcileCredentials(configured: { providerCode: string; envVar: string }[], stored: StoredCredentialRef[]): ReconciliationRow[] {
  const configuredKeys = new Set(configured.map((item) => `${item.providerCode}:${item.envVar}`));
  const storedKeys = new Set(stored.map((item) => `${item.providerCode}:${item.secretEnvVar}`));
  const rows: ReconciliationRow[] = [];
  for (const item of stored) {
    const present = configuredKeys.has(`${item.providerCode}:${item.secretEnvVar}`);
    const classification: CredentialClass = !item.isEnabled ? "disabled" : present ? "active" : "stale";
    rows.push({ providerCode: item.providerCode, envVar: item.secretEnvVar, classification, health: item.health });
  }
  for (const item of configured) {
    if (!storedKeys.has(`${item.providerCode}:${item.envVar}`)) {
      rows.push({ providerCode: item.providerCode, envVar: item.envVar, classification: "newly_configured", health: null });
    }
  }
  return rows.sort((a, b) => a.providerCode.localeCompare(b.providerCode) || a.envVar.localeCompare(b.envVar));
}

export function discoverForReconciliation(env: CredentialEnvMap = process.env) {
  const report = discoverCredentialEnvSlots(env);
  return report.providers.flatMap((provider) => provider.slots.map((slot) => ({ providerCode: slot.providerCode, envVar: slot.envVar })));
}

export function quotaRemaining(dailyLimit: number | null, reserved: number, confirmed: number) {
  if (dailyLimit == null) return { state: "unknown" as const, remaining: null };
  return { state: "known" as const, remaining: Math.max(0, dailyLimit - reserved - confirmed) };
}

export function sharedAllowanceNote() {
  return "Keys in one quota group share that group's allowance. Extra keys do not increase it.";
}
