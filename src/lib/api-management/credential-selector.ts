import { resolveSecretFromEnv } from "./credential-registry";
import type { CredentialEnvMap } from "./credential-env";
import { getProvider } from "./provider-registry";
import type { ApiManagementStore } from "./store";
import type { Clock, CredentialRecord, QuotaGroup } from "./types";
import { systemClock } from "./clock";

export type SelectionUnavailable = {
  ok: false;
  reason:
    | "provider_unknown"
    | "no_credentials"
    | "none_eligible"
    | "quota_exhausted"
    | "public_provider";
  message: string;
};

export type SelectionOk = {
  ok: true;
  credential: CredentialRecord | null;
  quotaGroup: QuotaGroup;
  secret: string | null;
};

export type SelectionResult = SelectionOk | SelectionUnavailable;

export type SelectCredentialOptions = {
  store: ApiManagementStore;
  providerCode: string;
  env?: CredentialEnvMap;
  clock?: Clock;
  /** Deterministic pick among equal weights when true (default). */
  deterministic?: boolean;
  /** Round-robin counter for fair distribution among equal weights. */
  fairCounter?: number;
};

function cooldownLockKey(credentialId: string): string {
  return `cred:cooldown:${credentialId}`;
}

export async function selectCredential(
  opts: SelectCredentialOptions,
): Promise<SelectionResult> {
  const clock = opts.clock ?? systemClock;
  const env = opts.env ?? process.env;
  const provider = getProvider(opts.providerCode);
  if (!provider) {
    return {
      ok: false,
      reason: "provider_unknown",
      message: `Unknown provider ${opts.providerCode}`,
    };
  }

  if (!provider.requiresCredential) {
    const groups = await opts.store.listQuotaGroups(provider.code);
    const group =
      groups.find((g) => g.name === "public-rate-limit") ?? groups[0];
    if (!group) {
      return {
        ok: false,
        reason: "none_eligible",
        message: "Public provider missing rate-limit quota group",
      };
    }
    return {
      ok: true,
      credential: null,
      quotaGroup: group,
      secret: null,
    };
  }

  const credentials = await opts.store.listCredentials(provider.code);
  if (credentials.length === 0) {
    return {
      ok: false,
      reason: "no_credentials",
      message: "No credential refs registered for provider",
    };
  }

  const nowMs = clock.now().getTime();
  const eligible: Array<{ cred: CredentialRecord; group: QuotaGroup; secret: string }> =
    [];

  for (const cred of credentials) {
    if (!cred.isEnabled) continue;
    if (cred.health === "disabled" || cred.health === "exhausted") continue;
    const secret = resolveSecretFromEnv(cred.secretEnvVar, env);
    if (!secret) continue;
    const cooldown = await opts.store.getLock(cooldownLockKey(cred.id));
    if (cooldown && cooldown.expiresAtMs > nowMs) continue;
    if (cred.cooldownUntil) {
      const until = Date.parse(cred.cooldownUntil);
      if (Number.isFinite(until) && until > nowMs) continue;
    }
    const group = await opts.store.getQuotaGroup(cred.quotaGroupId);
    if (!group) continue;
    eligible.push({ cred, group, secret });
  }

  if (eligible.length === 0) {
    return {
      ok: false,
      reason: "none_eligible",
      message: "No eligible credentials (disabled, missing secret, cooldown, or health)",
    };
  }

  eligible.sort((a, b) => {
    const w = b.cred.priorityWeight - a.cred.priorityWeight;
    if (w !== 0) return w;
    return a.cred.secretEnvVar.localeCompare(b.cred.secretEnvVar);
  });

  const topWeight = eligible[0].cred.priorityWeight;
  const top = eligible.filter((e) => e.cred.priorityWeight === topWeight);
  const idx =
    opts.deterministic === false && typeof opts.fairCounter === "number"
      ? opts.fairCounter % top.length
      : 0;
  const chosen = top[idx];

  return {
    ok: true,
    credential: chosen.cred,
    quotaGroup: chosen.group,
    secret: chosen.secret,
  };
}

export async function putCredentialCooldown(
  store: ApiManagementStore,
  credentialId: string,
  owner: string,
  untilMs: number,
  nowMs: number,
): Promise<void> {
  await store.tryAcquireLock(cooldownLockKey(credentialId), owner, untilMs, nowMs);
  if (store.setCredentialCooldown) {
    await store.setCredentialCooldown(credentialId, new Date(untilMs).toISOString());
  }
}
