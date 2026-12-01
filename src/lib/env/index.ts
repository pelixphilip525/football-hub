import {
  discoverCredentialEnvSlots,
  hasDatabaseConfig,
  hasR2Config,
  hasSupabaseConfig,
  listConfiguredCredentialSlots,
  listCredentialEnvProviders,
  registerCredentialEnvProvider,
  serverEnvSchema,
  toCredentialRefDrafts,
  type ServerEnv,
} from "./schema";

let cached: ServerEnv | null = null;

/**
 * Parse and cache server env. Throws on invalid shape.
 * Does not print secret values.
 */
export function getServerEnv(): ServerEnv {
  if (cached) return cached;

  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid environment configuration for fields: ${fields}`);
  }

  cached = parsed.data;
  return cached;
}

/** Reset cache — used by tests. */
export function resetServerEnvCache() {
  cached = null;
}

/**
 * Safe summary for admin/health checks — no secrets, no fingerprints,
 * no duplicate env-var groupings (those stay offline/admin tooling).
 */
export function getEnvHealthSummary() {
  const env = getServerEnv();
  const credentials = listConfiguredCredentialSlots();

  return {
    appName: env.NEXT_PUBLIC_APP_NAME,
    appUrl: env.NEXT_PUBLIC_APP_URL,
    nodeEnv: env.NODE_ENV,
    databases: {
      pooled: Boolean(process.env.DATABASE_URL?.trim()),
      direct: Boolean(process.env.DATABASE_DIRECT_URL?.trim()),
      core: Boolean(
        process.env.DATABASE_CORE_URL?.trim() || process.env.DATABASE_URL?.trim(),
      ),
      matches: Boolean(
        process.env.DATABASE_MATCHES_URL?.trim() ||
          process.env.DATABASE_URL?.trim(),
      ),
      statistics: Boolean(
        process.env.DATABASE_STATISTICS_URL?.trim() ||
          process.env.DATABASE_URL?.trim(),
      ),
      history: Boolean(
        process.env.DATABASE_HISTORY_URL?.trim() ||
          process.env.DATABASE_URL?.trim(),
      ),
      system: Boolean(
        process.env.DATABASE_SYSTEM_URL?.trim() ||
          process.env.DATABASE_URL?.trim(),
      ),
    },
    supabaseConfigured: hasSupabaseConfig(),
    supabaseSecretConfigured: Boolean(process.env.SUPABASE_SECRET_KEY?.trim()),
    r2Configured: hasR2Config(),
    syncEnabled: env.SYNC_ENABLED,
    credentials: {
      apiFootballSlots: credentials.apiFootballSlots,
      footballDataSlots: credentials.footballDataSlots,
      byProvider: credentials.byProvider,
      totalConfigured: credentials.totalConfigured,
      hasDuplicates: credentials.hasDuplicates,
    },
  };
}

export {
  discoverCredentialEnvSlots,
  hasDatabaseConfig,
  hasR2Config,
  hasSupabaseConfig,
  listConfiguredCredentialSlots,
  listCredentialEnvProviders,
  registerCredentialEnvProvider,
  serverEnvSchema,
  toCredentialRefDrafts,
};
export type { ServerEnv };
