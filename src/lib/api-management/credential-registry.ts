import {
  discoverCredentialEnvSlots,
  toCredentialRefDrafts,
  type CredentialEnvMap,
} from "./credential-env";
import { getProvider, listProviders } from "./provider-registry";
import type { ApiManagementStore } from "./store";
import type { CredentialRecord, QuotaGroup } from "./types";

export type CredentialSyncResult = {
  quotaGroups: QuotaGroup[];
  credentials: CredentialRecord[];
  skippedDuplicates: number;
  missingSecrets: string[];
};

/**
 * Idempotent sync of discovered env slots → DB credential refs.
 * Default: one shared quota group per authenticated provider (conservative).
 * Does not grant extra quota when new keys are added to a shared group.
 */
export async function syncCredentialsFromEnv(
  store: ApiManagementStore,
  env: CredentialEnvMap = process.env,
): Promise<CredentialSyncResult> {
  const report = discoverCredentialEnvSlots(env);
  const drafts = toCredentialRefDrafts(report);
  const skippedDuplicates = report.duplicateGroups.reduce(
    (n, g) => n + Math.max(0, g.envVars.length - 1),
    0,
  );

  const quotaGroups: QuotaGroup[] = [];
  const credentials: CredentialRecord[] = [];
  const missingSecrets: string[] = [];

  for (const provider of listProviders().filter((p) => p.requiresCredential)) {
    const group = await store.ensureQuotaGroup({
      providerCode: provider.code,
      name: "shared-default",
      sharedAllowance: true,
      dailyLimit: provider.defaultDailyLimit,
      minuteLimit: provider.defaultMinuteLimit,
      resetTimezone: provider.resetTimezone,
    });
    quotaGroups.push(group);

    const providerDrafts = drafts.filter((d) => d.providerCode === provider.code);
    for (const draft of providerDrafts) {
      const secret = env[draft.secretEnvVar];
      if (!secret || !String(secret).trim()) {
        missingSecrets.push(draft.secretEnvVar);
        continue;
      }
      // Skip secondary duplicates — keep first env var only
      const dup = report.duplicateGroups.find((g) =>
        g.envVars.includes(draft.secretEnvVar),
      );
      if (dup && dup.envVars[0] !== draft.secretEnvVar) {
        continue;
      }
      const row = await store.upsertCredentialRef({
        providerCode: draft.providerCode,
        secretEnvVar: draft.secretEnvVar,
        quotaGroupId: group.id,
        label: draft.label,
        health: "unknown",
        isEnabled: true,
        priorityWeight: draft.priorityWeight,
      });
      credentials.push(row);
    }
  }

  // Ensure public providers have a rate-limit-only quota group (no credentials)
  for (const provider of listProviders().filter((p) => !p.requiresCredential)) {
    const group = await store.ensureQuotaGroup({
      providerCode: provider.code,
      name: "public-rate-limit",
      sharedAllowance: true,
      dailyLimit: provider.defaultDailyLimit,
      minuteLimit: provider.defaultMinuteLimit,
      resetTimezone: provider.resetTimezone,
    });
    quotaGroups.push(group);
  }

  return { quotaGroups, credentials, skippedDuplicates, missingSecrets };
}

export async function activateCredential(
  store: ApiManagementStore,
  id: string,
): Promise<void> {
  await store.setCredentialEnabled(id, true);
}

export async function deactivateCredential(
  store: ApiManagementStore,
  id: string,
): Promise<void> {
  await store.setCredentialEnabled(id, false);
}

export function resolveSecretFromEnv(
  secretEnvVar: string,
  env: CredentialEnvMap = process.env,
): string | null {
  const v = env[secretEnvVar];
  if (!v || !String(v).trim()) return null;
  return String(v);
}

export function assertProviderNeedsCredential(providerCode: string): boolean {
  return Boolean(getProvider(providerCode)?.requiresCredential);
}
