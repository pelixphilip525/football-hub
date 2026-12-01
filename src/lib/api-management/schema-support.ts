import { getTableConfig } from "drizzle-orm/pg-core";
import { apiCredentialRefs, apiQuotaGroups } from "@/lib/db/schema";

/**
 * Offline assertion that Phase 3 tables support dynamic credentials:
 * env-var references (not secrets), activation, health, and quota groups.
 */
export function assertCredentialSchemaSupportsDynamicKeys(): {
  ok: true;
  credentialColumns: string[];
  quotaColumns: string[];
} {
  const cred = getTableConfig(apiCredentialRefs);
  const quota = getTableConfig(apiQuotaGroups);

  const credentialColumns = cred.columns.map((c) => c.name);
  const quotaColumns = quota.columns.map((c) => c.name);

  const requiredCred = [
    "provider_code",
    "secret_env_var",
    "quota_group_id",
    "health",
    "is_enabled",
    "priority_weight",
  ];
  const requiredQuota = [
    "provider_code",
    "name",
    "shared_allowance",
    "daily_limit",
    "minute_limit",
  ];

  for (const col of requiredCred) {
    if (!credentialColumns.includes(col)) {
      throw new Error(`api_credential_refs missing required column: ${col}`);
    }
  }
  for (const col of requiredQuota) {
    if (!quotaColumns.includes(col)) {
      throw new Error(`api_quota_groups missing required column: ${col}`);
    }
  }

  if (cred.schema !== "system" || quota.schema !== "system") {
    throw new Error("Credential tables must live in system schema");
  }

  return { ok: true, credentialColumns, quotaColumns };
}
