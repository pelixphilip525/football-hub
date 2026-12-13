import { neon } from "@neondatabase/serverless";
import { listCapabilities } from "@/lib/api-management/provider-capabilities";
import { getPooledDatabaseUrl } from "@/lib/db/urls";
import { discoverForReconciliation, quotaRemaining, reconcileCredentials, type ReconciliationRow } from "@/lib/admin/credentials";

const KNOWN = [
  { code: "api_football", name: "API-Football" },
  { code: "football_data", name: "Football-Data.org" },
  { code: "wikidata", name: "Wikidata" },
  { code: "wikimedia_commons", name: "Wikimedia Commons" },
  { code: "openfootball", name: "OpenFootball" },
  { code: "statsbomb", name: "StatsBomb Open Data" },
] as const;

export async function loadProviderCentre() {
  const sql = neon(getPooledDatabaseUrl());
  const cooldownColumns = await sql`
    select column_name from information_schema.columns
    where table_schema = 'system' and table_name = 'api_credential_refs' and column_name in ('cooldown_until', 'last_success_at')
  ` as { column_name: string }[];
  const cooldownReady = cooldownColumns.some((row) => row.column_name === "cooldown_until") && cooldownColumns.some((row) => row.column_name === "last_success_at");
  const stored = cooldownReady
    ? await sql`
      select provider_code, secret_env_var, is_enabled, health, cooldown_until::text as cooldown_until, last_success_at::text as last_success_at
      from system.api_credential_refs
      order by provider_code, secret_env_var
    ` as { provider_code: string; secret_env_var: string; is_enabled: boolean; health: string; cooldown_until: string | null; last_success_at: string | null }[]
    : (await sql`
      select provider_code, secret_env_var, is_enabled, health
      from system.api_credential_refs
      order by provider_code, secret_env_var
    ` as { provider_code: string; secret_env_var: string; is_enabled: boolean; health: string }[]).map((row) => ({ ...row, cooldown_until: null, last_success_at: null }));
  const groups = await sql`
    select id::text as id, provider_code, name, shared_allowance, daily_limit, minute_limit
    from system.api_quota_groups
    order by provider_code, name
  ` as { id: string; provider_code: string; name: string; shared_allowance: boolean; daily_limit: number | null; minute_limit: number | null }[];
  const usage = await sql`
    select quota_group_id::text as quota_group_id, usage_date, reserved_count, confirmed_count
    from system.api_usage_daily
    where usage_date = to_char(now() at time zone 'utc', 'YYYY-MM-DD')
  ` as { quota_group_id: string; usage_date: string; reserved_count: number; confirmed_count: number }[];
  const windows = await sql`select count(*)::int as n from system.rate_limit_windows` as { n: number }[];
  const registry = await sql`select code, display_name, is_active from ingestion.providers order by code` as { code: string; display_name: string; is_active: boolean }[];
  const configured = discoverForReconciliation();
  const reconciliation: ReconciliationRow[] = reconcileCredentials(
    configured,
    stored.map((row) => ({ providerCode: row.provider_code, secretEnvVar: row.secret_env_var, isEnabled: row.is_enabled, health: row.health })),
  );
  const usageByGroup = new Map(usage.map((row) => [row.quota_group_id, row]));
  return {
    providers: KNOWN.map((item) => {
      const recorded = stored.filter((row) => row.provider_code === item.code);
      const live = configured.filter((row) => row.providerCode === item.code);
      const registered = registry.find((row) => row.code === item.code);
      return {
        ...item,
        registry: registered ? (registered.is_active ? "active" : "inactive") : "not registered",
        configuredSlots: live.length,
        recordedSlots: recorded.length,
        capabilities: listCapabilities(item.code).map((row) => ({ operation: row.capability, status: row.status })),
      };
    }),
    reconciliation,
    quotas: groups.map((group) => {
      const day = usageByGroup.get(group.id);
      const reserved = Number(day?.reserved_count ?? 0);
      const confirmed = Number(day?.confirmed_count ?? 0);
      const limit = group.daily_limit == null ? null : Number(group.daily_limit);
      return {
        provider: group.provider_code,
        name: group.name,
        shared: group.shared_allowance,
        dailyLimit: limit,
        minuteLimit: group.minute_limit == null ? null : Number(group.minute_limit),
        reserved,
        confirmed,
        remaining: quotaRemaining(limit, reserved, confirmed),
      };
    }),
    rateWindows: Number(windows[0]?.n ?? 0),
    cooldownReady,
    lastSuccess: stored.map((row) => row.last_success_at).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
    cooldownUntil: stored.map((row) => row.cooldown_until).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
  };
}
