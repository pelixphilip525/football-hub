import type { ApiManagementStore } from "./store";

export function isMemoryQuotaStore(store: object): boolean {
  return (store as { __memory?: boolean }).__memory === true;
}

/**
 * Production collection must use the durable quota tables.
 * A memory store, a missing shared group, or a read failure stops the run
 * before a provider request.
 */
export async function assertProductionQuotaReady(
  store: ApiManagementStore,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (isMemoryQuotaStore(store)) return { ok: false, reason: "durable_quota_required" };
  try {
    const groups = await store.listQuotaGroups("football_data");
    const credentials = await store.listCredentials("football_data");
    const group = groups.find((item) => item.name === "shared-default" && item.sharedAllowance);
    if (!group) return { ok: false, reason: "quota_group_missing" };
    const enabled = credentials.some((item) => item.isEnabled && item.quotaGroupId === group.id);
    if (!enabled) return { ok: false, reason: "quota_credential_missing" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "quota_store_unavailable" };
  }
}
